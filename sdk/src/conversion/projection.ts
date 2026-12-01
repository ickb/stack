import { ccc } from "@ckb-ccc/core";
import { ICKB_LOGIC, ORDER, OWNED_OWNER } from "../constants.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../dao.ts";
import { withInternal } from "../internal.ts";
import { decodeReceiptData, depositedCkb, type ReceiptCell } from "../logic.ts";
import { OrderGroup } from "../order/cells.ts";
import {
  CELL_INPUT_SERIALIZED_SIZE,
  CELL_OUTPUT_SERIALIZATION_OVERHEAD,
  EMPTY_WITNESS_SERIALIZATION_SIZE,
  OUTPUT_DATA_SERIALIZATION_OVERHEAD,
} from "../order/fee.ts";
import { isCollectable } from "../order/fill.ts";
import type { WithdrawalGroup } from "../owned_owner.ts";
import { ckbFromUdt, minimumXudtCellCapacity } from "../udt.ts";
import { ceilDiv, compareBigInt } from "../utils/utils.ts";
import { maturity } from "./maturity.ts";
import type {
  AccountState,
  ConversionDirection,
  Position,
  State,
  StateInternals,
  SystemState,
} from "./types.ts";

/*
 * The limits of one transaction. The deployed iCKB xUDT script refuses any transaction with
 * more than 2,048 inputs, of any lock or type, once an iCKB cell is among them
 * (ckb-production-scripts c/xudt_rce.c, MAX_LOCK_SCRIPT_HASH_COUNT; 2,048 passes, measured
 * on the deployed binaries, 2026-11-11). So each input kind gets a fixed share, the
 * largest first, and an account with more waits for later transactions, each compacting
 * its share: 128 collected orders (`MAX_COLLECTED_ORDERS`) and 256 ready withdrawals
 * (`DAO_HEADER_INDEX_LIMIT`), two inputs each, 128
 * receipts, 256 iCKB cells and 806 plain cells. That leaves 90 for a plan's own inputs:
 * at most 32 withdrawn pool deposits (the bot's `DAO_OUTPUT_LIMIT / 2`; a conversion's
 * 30) and the bot's at most 58
 * matched orders. sdk/node/test/bot/input_shares.ts checks the sum.
 */

/** Receipts one transaction completes. */
export const MAX_OFFERED_RECEIPTS = 128;

/** iCKB cells one transaction spends, the largest amounts first: completion spends each. */
export const MAX_OFFERED_ICKB_CELLS = 256;

/** Plain cells one transaction spends, the largest first; the rest of the 2,048 inputs. */
export const MAX_OFFERED_PLAIN_CELLS = 806;

/**
 * The most orders one transaction collects. The deployed limit_order script keeps one
 * B-tree entry per order and runs out of heap at 330 orders in the worst master out-point
 * order found, not proven the worst (383 in sorted order; 316 is the B-tree's floor;
 * ickb/contracts PR #23 pins it). So 128 keeps a 2.6x margin, and with the bot's at most
 * 58 matches a transaction holds at most 186 orders. Each melt also costs about 80k
 * cycles, far within the 3.5B of a block a node verifies a sent transaction against
 * (measured on the deployed binaries, 2026-11-10). Anyone can mint order groups whose
 * master carries a user's lock, so without a cap every rebuild would melt the same
 * over-limit set and the node would refuse it for good.
 */
export const MAX_COLLECTED_ORDERS = 128;

/**
 * The state one read projects: what a wallet shows, its balances in three parts and its
 * positions one per conversion, and under the SDK's key (src/internal.ts) the sampled
 * system and the account's parts split by what the next transaction collects. Orders the bot would take whole in neither
 * direction ({@link isCollectable}) are collected and budgeted as account value, up to
 * {@link MAX_COLLECTED_ORDERS} a transaction, past which they wait for the next; the rest
 * stay on the book. `changeLock`, the signer's recommended lock, owns the outputs a
 * conversion creates, which `ckbConvertible` sets aside.
 *
 * The next transaction is offered a fixed share of each input kind, largest first (see
 * {@link MAX_OFFERED_PLAIN_CELLS}): the balances count everything the account owns, the two
 * Maxes only what is offered.
 */
export function projectState(
  system: SystemState,
  account: AccountState,
  orders: readonly OrderGroup[],
  changeLock: ccc.Script,
): State {
  const tip = system.tip.timestamp;
  // The orders the next transaction collects, largest first, so a dust order anyone can
  // mint under the user's lock waits its turn last.
  const { ready: availableOrders, rest: pendingOrders } = takeReady(
    largestFirst(
      orders,
      (group) => group.ckbValue + ckbFromUdt(group.udtValue, system.exchangeRatio),
    ),
    (group) => readyAt(group, system) <= tip,
    MAX_COLLECTED_ORDERS,
  );
  // The deployed DAO script addresses a withdrawal's deposit header only below
  // DAO_HEADER_INDEX_LIMIT, and the builder puts those headers first, so matured
  // withdrawals past that count wait a turn.
  const { ready: readyWithdrawals, rest: pendingWithdrawals } = takeReady(
    largestFirst(account.withdrawalGroups, (group) => group.ckbValue),
    (group) => group.owned.isReady,
    DAO_HEADER_INDEX_LIMIT,
  );
  const ickbCells = largestFirst(account.nativeUdtCells, udtOf).slice(
    0,
    MAX_OFFERED_ICKB_CELLS,
  );
  const cells = [
    ...largestFirst(account.capacityCells, capacityOf).slice(0, MAX_OFFERED_PLAIN_CELLS),
    ...ickbCells,
  ];
  const receipts = largestFirst(account.receipts, (receipt) => receipt.ckbValue).slice(
    0,
    MAX_OFFERED_RECEIPTS,
  );
  // An iCKB cell's capacity is the owner's CKB too: completion spends it like a plain cell.
  const ckbNative =
    sumValues(account.capacityCells, capacityOf) +
    sumValues(account.nativeUdtCells, capacityOf);
  const ickbNative = sumValues(account.nativeUdtCells, udtOf);
  const ckbAvailable =
    ckbNative +
    sumCkb(account.receipts) +
    sumCkb(readyWithdrawals) +
    sumCkb(availableOrders);
  const ickbAvailable = ickbNative + sumUdt(account.receipts) + sumUdt(availableOrders);
  const internals: StateInternals = {
    ...system,
    changeLock,
    cells,
    receipts,
    readyWithdrawals,
    pendingWithdrawals,
    availableOrders,
    pendingOrders,
    hasCollectable:
      availableOrders.length > 0 || receipts.length > 0 || readyWithdrawals.length > 0,
    ckbAvailable,
    ickbAvailable,
    ckbConvertible: convertibleCkb(
      { cells, receipts, availableOrders, readyWithdrawals },
      changeLock,
      system,
    ),
    ickbConvertible:
      sumValues(ickbCells, udtOf) + sumUdt(receipts) + sumUdt(availableOrders),
  };
  return withInternal(
    {
      exchangeRatio: system.exchangeRatio,
      ckbNative,
      ickbNative,
      ckbCollectable: ckbAvailable - ckbNative,
      ickbCollectable: ickbAvailable - ickbNative,
      cellSpaceCollectable: sumValues(
        [
          ...account.receipts.map(({ cell }) => cell),
          ...readyWithdrawals.map(({ owner }) => owner.cell),
          ...availableOrders.flatMap(({ order, master }) => [order.cell, master.cell]),
        ],
        cellSpaceOf,
      ),
      ckbConverting: sumCkb(pendingWithdrawals) + sumCkb(pendingOrders),
      ickbConverting: sumUdt(pendingOrders),
      ckbConvertible: internals.ckbConvertible,
      ickbConvertible: internals.ickbConvertible,
      hasCollectable: internals.hasCollectable,
      positions: positionsOf(
        [
          ...orders.map((group) => orderPart(group, system)),
          ...account.withdrawalGroups.map((group) => withdrawalPart(group, system)),
          ...account.receipts.map(receiptPart),
        ],
        tip,
      ),
      poolCkb: sumCkb(system.poolDeposits),
      apyPercent: system.apyPercent,
    },
    internals,
  );
}

// An order cell: capacity, the order lock (code hash and hash type, no args), the iCKB
// xUDT type and the mint's order data. Both deployments size these scripts alike.
const ORDER_CELL_SIZE = 8 + 33 + 69 + 89;
// A master's type is the order script.
const ORDER_SCRIPT_SIZE = 33;
// The largest witness a supported wallet signs with: JoyID's, under a thousand bytes.
const LARGEST_WITNESS_SIZE = 1000;
// The transaction's own fields and every cell dep the SDK or a signer adds, generously.
const TRANSACTION_FIXED_SIZE = 1000;
// What the size bound may still miss, at any fee rate a wallet plans at.
const FEE_MARGIN = ccc.One;

/**
 * The CKB a CKB-to-iCKB conversion can always spend: the offered CKB less the outputs
 * of the order-only shape, the one with the fewest cells to fund (the order cell, its
 * master, a plain and an iCKB change, the last always set aside for simplicity), and a fee
 * bound for that shape over every input the next transaction is offered, with the largest
 * supported witness. Never negative.
 *
 * @remarks The order-only shape, not a deposit: an order brings the bot the CKB it is
 * usually short of, and its 0.01% fee is earned back by DAO interest in under two days
 * (mainnet's rate was 2.0% a year in November 2026). A deposit shape would need a receipt reserve and a round-down for remainders an
 * order cannot represent.
 */
function convertibleCkb(
  {
    cells,
    receipts,
    availableOrders,
    readyWithdrawals,
  }: Pick<StateInternals, "cells" | "receipts" | "availableOrders" | "readyWithdrawals">,
  changeLock: ccc.Script,
  { feeRate }: SystemState,
): bigint {
  const lockSize = changeLock.occupiedSize;
  const outputSizes = [
    ORDER_CELL_SIZE,
    8 + lockSize + ORDER_SCRIPT_SIZE,
    8 + lockSize,
    Number(minimumXudtCellCapacity(changeLock) / ccc.One),
  ];
  const occupied = outputSizes.reduce((sum, size) => sum + size, 0);
  const inputs =
    cells.length +
    receipts.length +
    2 * availableOrders.length +
    2 * readyWithdrawals.length;
  // Each receipt names its deposit header, each withdrawal its two, the plan its tip.
  const headerDeps = receipts.length + 2 * readyWithdrawals.length + 1;
  const size =
    TRANSACTION_FIXED_SIZE +
    LARGEST_WITNESS_SIZE +
    inputs * (CELL_INPUT_SERIALIZED_SIZE + EMPTY_WITNESS_SERIALIZATION_SIZE) +
    occupied +
    outputSizes.length *
      (CELL_OUTPUT_SERIALIZATION_OVERHEAD + OUTPUT_DATA_SERIALIZATION_OVERHEAD) +
    headerDeps * 32;
  const fee = ceilDiv(BigInt(size) * feeRate, 1000n) + FEE_MARGIN;
  const offered =
    sumValues(cells, capacityOf) +
    sumCkb(receipts) +
    sumCkb(readyWithdrawals) +
    sumCkb(availableOrders);
  return ccc.numMax(offered - BigInt(occupied) * ccc.One - fee, 0n);
}

/** One part of a conversion the account holds, dated and valued as its position counts it. */
interface Part {
  txHash: ccc.Hex;
  direction: ConversionDirection;
  /** What the part took, in the source unit. */
  amount: bigint;
  progress: number;
  createdAt: bigint;
  readyAt: bigint;
}

/**
 * An order, at the fill its cell shows: the share of its value, at its own ratio, already
 * on its output side. It took what its mint offered; its master names the mint's
 * transaction.
 */
function orderPart(group: OrderGroup, system: SystemState): Part {
  const { origin, order } = group;
  const isCkb2Udt = origin.data.info.isCkb2Udt();
  return {
    txHash: group.master.cell.outPoint.txHash,
    direction: isCkb2Udt ? "ckb-to-ickb" : "ickb-to-ckb",
    amount: isCkb2Udt ? origin.ckbUnoccupied : origin.udtValue,
    progress: fraction(order.absProgress, order.absTotal),
    createdAt: group.header.timestamp,
    readyAt: readyAt(group, system),
  };
}

/**
 * A direct withdrawal, linear in time from its request to its claim. It took its deposit's
 * iCKB; the request and its owner marker share the conversion's transaction.
 */
function withdrawalPart(group: WithdrawalGroup, system: SystemState): Part {
  const createdAt = group.owned.requestHeader.timestamp;
  const ready = readyAt(group, system);
  const wait = ready - createdAt;
  // The scan may see a request committed after the read's tip: not started yet.
  const waited = ccc.numMin(ccc.numMax(system.tip.timestamp - createdAt, 0n), wait);
  return {
    txHash: group.owner.cell.outPoint.txHash,
    direction: "ickb-to-ckb",
    amount: group.udtValue,
    progress: fraction(waited, wait),
    createdAt,
    readyAt: ready,
  };
}

/** A receipt, done: it took its deposits' whole capacity, and is ready from their block. */
function receiptPart(receipt: ReceiptCell): Part {
  return {
    txHash: receipt.cell.outPoint.txHash,
    direction: "ckb-to-ickb",
    amount: depositedCkb(decodeReceiptData(receipt.cell.outputData)),
    progress: 1,
    createdAt: receipt.header.timestamp,
    readyAt: receipt.header.timestamp,
  };
}

/**
 * The parts grouped into one position per transaction and direction, newest first. Only a
 * transaction built outside the SDK holds parts of both directions: its two positions
 * share its hash, since summing them would mix units.
 */
function positionsOf(parts: readonly Part[], tip: bigint): Position[] {
  // Map.groupBy is ES2024, past the SDK's floor (sdk/docs/package.md#runtime).
  const groups = new Map<string, [Part, ...Part[]]>();
  for (const part of parts) {
    const key = `${part.txHash}/${part.direction}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [part]);
    } else {
      group.push(part);
    }
  }
  return [...groups.values()]
    .map((group): Position => {
      const [{ txHash, direction, createdAt, readyAt: firstReadyAt }, ...rest] = group;
      const amount = sumValues(group, (part) => part.amount);
      // A part worth nothing weighs nothing; a position worth nothing has nothing left.
      const weighted = group.reduce(
        (sum, part) => sum + Number(part.amount) * part.progress,
        0,
      );
      return {
        txHash,
        direction,
        amount,
        progress: amount === 0n ? 1 : weighted / Number(amount),
        collectable: collectableOf(group, tip),
        createdAt,
        readyAt: ccc.numMax(firstReadyAt, ...rest.map((part) => part.readyAt)),
      };
    })
    .toSorted((left, right) => compareBigInt(right.createdAt, left.createdAt));
}

/** How many of a position's parts are collectable at the tip: none, some or all. */
function collectableOf(parts: readonly Part[], tip: bigint): Position["collectable"] {
  const ready = parts.filter((part) => part.readyAt <= tip).length;
  if (ready === 0) {
    return "none";
  }
  return ready === parts.length ? "all" : "some";
}

/** `part / whole` as a number, 1 for an empty whole: nothing is left to do. */
function fraction(part: bigint, whole: bigint): number {
  return whole > 0n ? Number(part) / Number(whole) : 1;
}

/**
 * When an order or a withdrawal group is collectable, never `0n`: an order the bot would take whole in neither
 * direction ({@link isCollectable}) at the tip, since the next transaction collects it,
 * else at its fill estimate, always past the tip; a withdrawal group at its claim, which
 * is at or before the tip exactly when it has matured. The projection's split and the
 * positions' dates read the same formula; a receipt is ready from its deposit block.
 */
function readyAt(position: OrderGroup | WithdrawalGroup, system: SystemState): bigint {
  if (position instanceof OrderGroup) {
    return isCollectable(position, system)
      ? system.tip.timestamp
      : maturity(position.order, system);
  }
  return position.owned.claimEpoch.toUnix(system.tip);
}

/**
 * The ready items, in the given order, up to `cap`, and the rest. A ready item past the cap
 * keeps its past `readyAt` and goes with the transaction after.
 */
function takeReady<T>(
  items: readonly T[],
  isReady: (item: T) => boolean,
  cap: number,
): { ready: T[]; rest: T[] } {
  const ready: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (isReady(item) && ready.length < cap) {
      ready.push(item);
    } else {
      rest.push(item);
    }
  }
  return { ready, rest };
}

function largestFirst<T>(items: readonly T[], value: (item: T) => bigint): T[] {
  return items.toSorted((left, right) => compareBigInt(value(right), value(left)));
}

function capacityOf(cell: ccc.Cell): bigint {
  return cell.cellOutput.capacity;
}

function udtOf(cell: ccc.Cell): bigint {
  return ccc.udtBalanceFrom(cell.outputData);
}

/**
 * The CKB a conversion's cell holds beyond what it converts, which collecting returns: an
 * order cell's occupied capacity, and the whole capacity of an order's master, a receipt and
 * a withdrawal's owner cell (sdk/docs/projection.md#cell-space). Zero for any other cell. The
 * build values the cells it creates and the projection the cells it collects by this one
 * rule, so a conversion's cell space reads the same at its request and at its collection.
 */
export function cellSpaceOf(cell: ccc.CellAny): bigint {
  const { lock, type, capacity } = cell.cellOutput;
  if (lock.eq(ORDER)) {
    return ccc.fixedPointFrom(cell.occupiedSize);
  }
  return type !== undefined && [ORDER, ICKB_LOGIC, OWNED_OWNER].some((s) => type.eq(s))
    ? capacity
    : 0n;
}

export function sumCkb(items: ReadonlyArray<{ ckbValue: bigint }>): bigint {
  return sumValues(items, (item) => item.ckbValue);
}

export function sumUdt(items: ReadonlyArray<{ udtValue: bigint }>): bigint {
  return sumValues(items, (item) => item.udtValue);
}

function sumValues<T>(items: readonly T[], project: (item: T) => bigint): bigint {
  let total = 0n;
  for (const item of items) {
    total += project(item);
  }
  return total;
}
