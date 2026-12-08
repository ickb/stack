import { ccc } from "@ckb-ccc/core";
import { ICKB_LOGIC, ICKB_UDT, ORDER, OWNED_OWNER } from "../constants.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../dao.ts";
import { withInternal } from "../internal.ts";
import { decodeReceiptData, depositedCkb, type ReceiptCell } from "../logic.ts";
import type { OrderGroup } from "../order/cells.ts";
import {
  CELL_INPUT_SERIALIZED_SIZE,
  CELL_OUTPUT_SERIALIZATION_OVERHEAD,
  EMPTY_WITNESS_SERIALIZATION_SIZE,
  OUTPUT_DATA_SERIALIZATION_OVERHEAD,
} from "../order/fee.ts";
import { fillsWhole, isCollectable } from "../order/fill.ts";
import type { WithdrawalGroup } from "../owned_owner.ts";
import { ckbFromUdt, minimumXudtCellCapacity } from "../udt.ts";
import { ceilDiv, compareBigInt } from "../utils/utils.ts";
import { maturity, sits } from "./maturity.ts";
import type {
  AccountState,
  ConversionDirection,
  Position,
  State,
  StateInternals,
  SystemState,
} from "./types.ts";

// Each input kind's share of one transaction's 2,048 inputs, the largest first; an account
// with more waits for later transactions. Collected orders take two inputs each (order and
// master), ready withdrawals two (request and owner), and a plan keeps 90: up to 32
// withdrawn pool deposits and the bot's 58 matches. input_shares.ts checks the sum
// (sdk/docs/transaction_limits.md#shares-of-the-inputs).

/** Receipts one transaction completes. */
export const MAX_OFFERED_RECEIPTS = 128;

/** iCKB cells one transaction spends, the largest amounts first: completion spends each. */
export const MAX_OFFERED_ICKB_CELLS = 256;

/** Plain cells one transaction spends, the largest first; the rest of the 2,048 inputs. */
export const MAX_OFFERED_PLAIN_CELLS = 806;

/**
 * The most orders one transaction collects: a 2.6x margin under the 330 the deployed
 * order script holds (sdk/docs/transaction_limits.md#the-bounds).
 */
export const MAX_COLLECTED_ORDERS = 128;

/**
 * The state one read projects, its internals under the SDK's key (src/internal.ts). The
 * balances count everything the account owns, the two Maxes only what the next transaction
 * is offered. Orders the bot would take whole in neither direction ({@link isCollectable})
 * are collected, up to {@link MAX_COLLECTED_ORDERS} a transaction. `changeLock` owns the
 * outputs a conversion creates. Why: sdk/docs/projection.md.
 */
export function projectState(
  system: SystemState,
  account: AccountState,
  orders: readonly OrderGroup[],
  changeLock: ccc.Script,
): State {
  // The orders the next transaction collects, largest first, so a dust order anyone can
  // mint under the user's lock waits its turn last.
  const { ready: availableOrders, rest: pendingOrders } = takeReady(
    largestFirst(
      orders,
      (group) => group.ckbValue + ckbFromUdt(group.udtValue, system.exchangeRatio),
    ),
    (group) => isCollectable(group, system),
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
  // A receipt cell's capacity doesn't grow with its deposit: its value is the iCKB it redeems.
  const receipts = largestFirst(
    account.receipts,
    (receipt) => receipt.ckbValue + ckbFromUdt(receipt.udtValue, system.exchangeRatio),
  ).slice(0, MAX_OFFERED_RECEIPTS);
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
  const convertible = convertibleCkb(
    { cells, receipts, availableOrders, readyWithdrawals },
    changeLock,
    system,
  );
  const maxBuy = maxBuyCkb({ ...system, pendingOrders });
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
    ckbConvertible: maxBuy === undefined ? convertible : ccc.numMin(convertible, maxBuy),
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
          ...readyWithdrawals.map(({ owner }) => owner),
          ...availableOrders.flatMap(({ order, master }) => [order.cell, master]),
        ],
        cellSpaceOf,
      ),
      ckbConverting: sumCkb(pendingWithdrawals) + sumCkb(pendingOrders),
      ickbConverting: sumUdt(pendingOrders),
      ckbConvertible: internals.ckbConvertible,
      ickbConvertible: internals.ickbConvertible,
      hasCollectable: internals.hasCollectable,
      positions: positionsOf(system.tip.timestamp, [
        ...availableOrders.map((group) => orderPart(group, undefined)),
        ...pendingOrders.map((group) => orderPart(group, orderWait(group, system))),
        ...readyWithdrawals.map((group) => withdrawalPart(group, system, true)),
        ...pendingWithdrawals.map((group) => withdrawalPart(group, system, false)),
        ...account.receipts.map(receiptPart),
      ]),
      poolCkb: sumCkb(system.poolDeposits),
      apyPercent: system.apyPercent,
    },
    internals,
  );
}

/**
 * The most CKB the wallet's next buy takes: the read's buy limit less the CKB still unfilled
 * in the wallet's own buys the bot would fill, never negative; none without a limit. The
 * bot fills the newer, better-priced buys first, so an own buy still waiting would be left
 * past its margin by the next; a buy no bot fills is collected and takes none
 * (sdk/docs/transaction_completion.md#the-buy-limit).
 */
export function maxBuyCkb({
  buyLimitCkb,
  pendingOrders,
  exchangeRatio,
  feeRate,
}: Pick<StateInternals, "buyLimitCkb" | "pendingOrders" | "exchangeRatio" | "feeRate">):
  bigint | undefined {
  if (buyLimitCkb === undefined) {
    return undefined;
  }
  const waiting = pendingOrders
    .filter((group) => fillsWhole(group, true, exchangeRatio, feeRate))
    .reduce((ckb, group) => ckb + group.order.ckbUnoccupied, 0n);
  return ccc.numMax(buyLimitCkb - waiting, 0n);
}

// An order cell: capacity, the order lock, the iCKB xUDT type and the mint's order data.
const ORDER_CELL_SIZE = 8 + ORDER.occupiedSize + ICKB_UDT.occupiedSize + 89;
// The largest witness a supported wallet signs with: JoyID's, under a thousand bytes.
const LARGEST_WITNESS_SIZE = 1000;
// A withdrawal's witness: WitnessArgs (a 16-byte header and the 12-byte input type, a
// length and the 8-byte header index) in its 4-byte length, plus its 4-byte offset.
const WITHDRAWAL_WITNESS_SIZE = 36;
// The transaction's own fields and every cell dep the SDK or a signer adds, generously.
const TRANSACTION_FIXED_SIZE = 1000;
// What the size bound may still miss, at any fee rate a wallet plans at.
const FEE_MARGIN = ccc.One;

/**
 * The CKB a CKB-to-iCKB conversion can always spend: the offered CKB less the outputs
 * of its one shape, an order (the order cell, its master, a plain and an iCKB change, the
 * last always set aside for simplicity), and a fee bound for that shape over every input
 * the next transaction is offered, with the largest supported witness. Never negative.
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
    // A master's type is the order script.
    8 + lockSize + ORDER.occupiedSize,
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
    // A withdrawal request's witness is no empty one: its input type names a header.
    readyWithdrawals.length *
      (WITHDRAWAL_WITNESS_SIZE - EMPTY_WITNESS_SERIALIZATION_SIZE) +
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

/**
 * One part of a conversion the account holds, valued as its position counts it. Whether it
 * is collectable now is the projection's split, not a date: a part still converting
 * carries when it is expected collectable. A date at or before the tip meaning ready was
 * rejected: it would collect an order whose estimate passed while the bot would still fill
 * it, and a collectable part would need a made-up date.
 */
interface Part {
  txHash: ccc.Hex;
  direction: ConversionDirection;
  /** What the part took, in the source unit. */
  amount: bigint;
  progress: number;
  createdAt: bigint;
  /** Undefined when it is collectable now. */
  converting: Wait | undefined;
}

/** When a converting part is expected collectable, and whether the bot leaves it sitting. */
interface Wait {
  /** Unix milliseconds, possibly past: an estimate that ran out keeps its date. */
  readyAt: bigint;
  /** An order the bot would take that has sat unfilled; its position is late once due. */
  sits: boolean;
}

/**
 * An order, at the fill its cell shows: the share of its value, at its own ratio, already
 * on its output side; done once the next transaction collects it, filled or not. It took
 * what its mint offered; its master names the mint's transaction.
 */
function orderPart(group: OrderGroup, converting: Wait | undefined): Part {
  const { origin, order } = group;
  const isCkb2Udt = origin.data.info.isCkb2Udt();
  return {
    txHash: group.master.outPoint.txHash,
    direction: isCkb2Udt ? "ckb-to-ickb" : "ickb-to-ckb",
    amount: isCkb2Udt ? origin.ckbUnoccupied : origin.udtValue,
    progress: converting === undefined ? 1 : fraction(order.absProgress, order.absTotal),
    createdAt: group.header.timestamp,
    converting,
  };
}

/**
 * A converting order's date. One the bot would still take has its fill estimate, and may be
 * left sitting. A collectable one past the cap waits only for a later transaction, not for
 * the bot: dated at its request, a real past date, as a matured withdrawal keeps its
 * claim, and never sitting.
 */
function orderWait(group: OrderGroup, system: SystemState): Wait {
  if (isCollectable(group, system)) {
    return { readyAt: group.header.timestamp, sits: false };
  }
  return { readyAt: maturity(group, system), sits: sits(group, system) };
}

/**
 * A direct withdrawal, linear in time from its request to its claim. It took its deposit's
 * iCKB; the request and its owner marker share the conversion's transaction. A matured one
 * past the header cap converts until a later transaction, from its claim, never late.
 */
function withdrawalPart(
  group: WithdrawalGroup,
  system: SystemState,
  isCollected: boolean,
): Part {
  const createdAt = group.owned.requestHeader.timestamp;
  const readyAt = group.owned.claimEpoch.toUnix(system.tip);
  const wait = readyAt - createdAt;
  // The scan may see a request committed after the read's tip: not started yet.
  const waited = ccc.numMin(ccc.numMax(system.tip.timestamp - createdAt, 0n), wait);
  return {
    txHash: group.owner.outPoint.txHash,
    direction: "ickb-to-ckb",
    amount: group.udtValue,
    progress: fraction(waited, wait),
    createdAt,
    converting: isCollected ? undefined : { readyAt, sits: false },
  };
}

/** A receipt, done: it took its deposits' whole capacity, and is collectable at once. */
function receiptPart(receipt: ReceiptCell): Part {
  return {
    txHash: receipt.cell.outPoint.txHash,
    direction: "ckb-to-ickb",
    amount: depositedCkb(decodeReceiptData(receipt.cell.outputData)),
    progress: 1,
    createdAt: receipt.header.timestamp,
    converting: undefined,
  };
}

/**
 * The parts grouped into one position per transaction and direction, newest first. Only a
 * transaction built outside the SDK holds parts of both directions: its two positions
 * share its hash, since summing them would mix units.
 */
function positionsOf(tip: bigint, parts: readonly Part[]): Position[] {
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
    .toSorted((left, right) => compareBigInt(right[0].createdAt, left[0].createdAt))
    .map((group): Position => {
      const [{ txHash, direction, createdAt }] = group;
      const amount = sumValues(group, (part) => part.amount);
      // A part worth nothing weighs nothing; a position worth nothing has nothing left.
      const weighted = group.reduce(
        (sum, part) => sum + Number(part.amount) * part.progress,
        0,
      );
      const position = {
        txHash,
        direction,
        amount,
        progress: amount === 0n ? 1 : weighted / Number(amount),
        createdAt: new Date(Number(createdAt)),
      };
      const waits = group.flatMap((part) => part.converting ?? []);
      if (waits.length === 0) {
        return { ...position, collectable: "all" };
      }
      const readyAt = waits.reduce(
        (latest, wait) => ccc.numMax(latest, wait.readyAt),
        0n,
      );
      return {
        ...position,
        collectable: waits.length === group.length ? "none" : "some",
        readyAt: new Date(Number(readyAt)),
        // Late only once the position's own date, the latest of its parts', has passed: a
        // sitting order beside a part that converts later reads as due on that later date.
        isLate: readyAt <= tip && waits.some((wait) => wait.sits),
      };
    });
}

/** `part / whole` as a number, 1 for an empty whole: nothing is left to do. */
function fraction(part: bigint, whole: bigint): number {
  return whole > 0n ? Number(part) / Number(whole) : 1;
}

/**
 * The ready items, in the given order, up to `cap`, and the rest. A ready item past the cap
 * converts until the transaction after.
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
 * It stays inside `ckbCollectable`, so the three balance parts still add up to what the
 * account holds; a figure per position or per build would only repeat the one total a
 * collect screen shows.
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
