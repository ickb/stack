/**
 * Property layer over projectState: for any account, floods past every share included,
 * the split into what the next transaction takes and what waits, the balances and the
 * positions keep their documented invariants (sdk/docs/projection.md).
 *
 * The generators aim at the edges, where past bugs hid: each kind's count is biased to
 * empty, near-empty and just around its share, values to ties and zero, dates to the
 * boundaries of a late order, and transaction hashes to a few, so parts of several kinds
 * share a position.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BOT_TURN_MS } from "../../../src/conversion/maturity.ts";
import {
  MAX_COLLECTED_ORDERS,
  MAX_OFFERED_ICKB_CELLS,
  MAX_OFFERED_PLAIN_CELLS,
  MAX_OFFERED_RECEIPTS,
  projectState,
  sumCkb,
  sumUdt,
} from "../../../src/conversion/projection.ts";
import type {
  AccountState,
  State,
  StateInternals,
} from "../../../src/conversion/types.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../../../src/dao.ts";
import { internalsOf } from "../../../src/internal.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { isCollectable } from "../../../src/order/fill.ts";
import type { WithdrawalGroup } from "../../../src/owned_owner.ts";
import { ckbFromUdt } from "../../../src/udt.ts";
import { makeOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";
import {
  nativeUdtCell,
  plainCapacityCell,
  receiptValue,
  withdrawalValue,
} from "../../conversion/withdrawal_quotes/support/sdk_cell_support.ts";
import { headerLike, state } from "../../transaction/base/support/sdk_core_support.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
// A flood builds up to a thousand cells and a hundred order groups a run, and mutation
// testing reruns this file per mutant: few runs, aimed at the edges.
fc.configureGlobal({
  numRuns: 60,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const TIP_NUMBER = 1000n;
const TIP_MS = 10_000_000n;
const system = state({ tip: headerLike(TIP_NUMBER, { timestamp: TIP_MS }) });
const lock = script("11");
const PAR = { ckbScale: 1n, udtScale: 1n };
type Scales = typeof PAR;

const amount = fc.oneof(
  { arbitrary: fc.constantFrom(0n, 1n, ccc.fixedPointFrom(100_000)), weight: 1 },
  { arbitrary: fc.bigInt({ min: 0n, max: 10n ** 14n }), weight: 3 },
);
const txByte = fc.oneof(
  { arbitrary: fc.constantFrom("01", "02", "03"), weight: 3 },
  { arbitrary: fc.nat(255).map((b) => b.toString(16).padStart(2, "0")), weight: 1 },
);
// A grid of request dates, plus where a seller's one-turn estimate meets the tip.
const instant = fc.oneof(
  fc.constantFrom(0n, TIP_MS - BOT_TURN_MS, TIP_MS - BOT_TURN_MS + 1n, TIP_MS),
  fc.nat(100).map((k) => (TIP_MS * BigInt(k)) / 100n),
);
// Hashing a header costs more than the rest of a part: one per date.
const headers = new Map<bigint, ccc.ClientBlockHeader>();
function requestHeader(timestamp: bigint): ccc.ClientBlockHeader {
  const header = headers.get(timestamp) ?? headerLike(1n, { timestamp });
  headers.set(timestamp, header);
  return header;
}

function withdrawalArb(isReady: boolean): fc.Arbitrary<WithdrawalGroup> {
  return fc
    .record({
      ckbValue: amount,
      udtValue: amount,
      byte: txByte,
      created: instant,
      span: instant,
    })
    .map(({ created, span, ...rest }) =>
      withdrawalValue({
        ...rest,
        isReady,
        // As the scan reads it, a request is ready once its claim has passed.
        maturityUnix: isReady
          ? created + (span % (TIP_MS - created + 1n))
          : TIP_MS + 1n + span,
        requestHeader: requestHeader(created),
      }),
    );
}

// Every order cell has the same layout, so one size serves them all.
const ORDER_OCCUPIED = ccc.fixedPointFrom(
  makeOrderGroup({ ownerLock: lock, txHashByte: "00" }).orderCell.occupiedSize,
);

/** An order at par is worth nothing to the bot, so it is collectable; the others may fill. */
function orderArb(ratios: readonly [Scales, ...Scales[]]): fc.Arbitrary<OrderGroup> {
  return fc
    .record({
      txHashByte: txByte,
      isCkb2Udt: fc.boolean(),
      ratio: fc.constantFrom(...ratios),
      extra: amount,
      udtValue: amount,
      created: instant,
      // Below the tip's block, an order has sat past the bot's threshold.
      blockNumber: fc.oneof(
        fc.constant(TIP_NUMBER),
        fc.bigInt({ min: 0n, max: TIP_NUMBER - 1n }),
      ),
    })
    .map(
      ({ extra, created, ...rest }) =>
        makeOrderGroup({
          ...rest,
          ownerLock: lock,
          orderCapacity: ORDER_OCCUPIED + extra,
          header: requestHeader(created),
        }).group,
    );
}

interface Input {
  account: AccountState;
  orders: OrderGroup[];
}

/** An account whose kinds each draw their items from `kind`, given the kind's share. */
function accountArb(
  kind: <T>(share: number, item: fc.Arbitrary<T>) => fc.Arbitrary<T[]>,
): fc.Arbitrary<Input> {
  // Up to 12, so a late order and a later part share a position in nearly every run.
  const few = <T>(item: fc.Arbitrary<T>): fc.Arbitrary<T[]> =>
    fc.array(item, { maxLength: 12 });
  return fc
    .record({
      capacityCells: kind(
        MAX_OFFERED_PLAIN_CELLS,
        fc.tuple(amount, txByte).map(([c, b]) => plainCapacityCell(c, lock, b)),
      ),
      nativeUdtCells: kind(
        MAX_OFFERED_ICKB_CELLS,
        fc
          .tuple(amount, amount, txByte)
          .map(([u, c, byte]) => nativeUdtCell(u, { capacity: c, byte })),
      ),
      receipts: kind(
        MAX_OFFERED_RECEIPTS,
        fc.tuple(amount, amount, txByte).map(([c, u, b]) => receiptValue(c, u, b)),
      ),
      matured: kind(DAO_HEADER_INDEX_LIMIT, withdrawalArb(true)),
      immature: few(withdrawalArb(false)),
      collectable: kind(MAX_COLLECTED_ORDERS, orderArb([PAR])),
      fillable: few(
        orderArb([PAR, { ckbScale: 2n, udtScale: 1n }, { ckbScale: 1n, udtScale: 2n }]),
      ),
    })
    .map(({ matured, immature, collectable, fillable, ...cells }) => ({
      account: { ...cells, withdrawalGroups: [...matured, ...immature] },
      orders: [...collectable, ...fillable],
    }));
}

/** Any account: each kind empty or near-empty, just around its share, or up to past it. */
const floodArb = accountArb(<T>(share: number, item: fc.Arbitrary<T>) =>
  fc.oneof(
    { arbitrary: fc.array(item, { maxLength: 2 }), weight: 2 },
    {
      arbitrary: fc.array(item, { minLength: share - 1, maxLength: share + 1 }),
      weight: 2,
    },
    { arbitrary: fc.array(item, { maxLength: share + 8 }), weight: 1 },
  ),
);

function project({ account, orders }: Input): { s: State; i: StateInternals } {
  const s = projectState(system, account, orders, lock);
  return { s, i: internalsOf(s) };
}

/**
 * `taken` and `left` split `all`; only ready items are taken, the largest first, and a
 * ready item is left only when the share is full.
 */
function expectTakenLargestFirst<T>(
  all: readonly T[],
  [taken, left]: readonly [readonly T[], readonly T[]],
  {
    share,
    isReady,
    value,
  }: { share: number; isReady: (t: T) => boolean; value: (t: T) => bigint },
): void {
  // By identity: deep equality over a thousand cells costs seconds a run.
  const split = new Set([...taken, ...left]);
  expect(taken.length + left.length).toBe(all.length);
  expect(all.every((t) => split.has(t))).toBe(true);
  expect(taken.every(isReady)).toBe(true);
  const waiting = left.filter(isReady);
  if (waiting.length === 0) {
    return;
  }
  expect(taken).toHaveLength(share);
  const most = waiting.map(value).reduce((m, v) => ccc.numMax(m, v), 0n);
  expect(taken.every((t) => value(t) >= most)).toBe(true);
}

/** The offered items of a kind with no pending list, and the rest. */
function offered<T>(all: readonly T[], taken: readonly T[]): [readonly T[], T[]] {
  const set = new Set(taken);
  return [taken, all.filter((t) => !set.has(t))];
}

const capacityOf = (c: ccc.Cell): bigint => c.cellOutput.capacity;
const udtOf = (c: ccc.Cell): bigint => ccc.udtBalanceFrom(c.outputData);
const always = (): boolean => true;

/** The positions the given parts belong to, by transaction and direction. */
function positionKeys(
  orders: readonly OrderGroup[],
  withdrawals: readonly WithdrawalGroup[],
): Set<string> {
  return new Set([
    ...orders.map(
      (g) =>
        `${g.master.cell.outPoint.txHash}/${g.origin.data.info.isCkb2Udt() ? "ckb-to-ickb" : "ickb-to-ckb"}`,
    ),
    ...withdrawals.map((g) => `${g.owner.cell.outPoint.txHash}/ickb-to-ckb`),
  ]);
}

function expectSplit({ account, orders }: Input, { i }: { i: StateInternals }): void {
  const plain = i.cells.filter((c) => c.cellOutput.type === undefined);
  const ickb = i.cells.filter((c) => c.cellOutput.type !== undefined);
  expectTakenLargestFirst(account.capacityCells, offered(account.capacityCells, plain), {
    share: MAX_OFFERED_PLAIN_CELLS,
    isReady: always,
    value: capacityOf,
  });
  expectTakenLargestFirst(account.nativeUdtCells, offered(account.nativeUdtCells, ickb), {
    share: MAX_OFFERED_ICKB_CELLS,
    isReady: always,
    value: udtOf,
  });
  expectTakenLargestFirst(account.receipts, offered(account.receipts, i.receipts), {
    share: MAX_OFFERED_RECEIPTS,
    isReady: always,
    value: (r) => r.ckbValue,
  });
  expectTakenLargestFirst(
    account.withdrawalGroups,
    [i.readyWithdrawals, i.pendingWithdrawals],
    {
      share: DAO_HEADER_INDEX_LIMIT,
      isReady: (g) => g.owned.isReady,
      value: (g) => g.ckbValue,
    },
  );
  expectTakenLargestFirst(orders, [i.availableOrders, i.pendingOrders], {
    share: MAX_COLLECTED_ORDERS,
    isReady: (g) => isCollectable(g, system),
    value: (g) => g.ckbValue + ckbFromUdt(g.udtValue, system.exchangeRatio),
  });
}

function expectConserved({ account, orders }: Input, { s }: { s: State }): void {
  const cells = [...account.capacityCells, ...account.nativeUdtCells];
  expect(s.ckbNative + s.ckbCollectable + s.ckbConverting).toBe(
    cells.reduce((sum, c) => sum + capacityOf(c), 0n) +
      sumCkb(account.receipts) +
      sumCkb(account.withdrawalGroups) +
      sumCkb(orders),
  );
  expect(s.ickbNative + s.ickbCollectable + s.ickbConverting).toBe(
    account.nativeUdtCells.reduce((sum, c) => sum + udtOf(c), 0n) +
      sumUdt(account.receipts) +
      sumUdt(orders),
  );
}

function expectPositions({ s, i }: { s: State; i: StateInternals }): void {
  const pending = positionKeys(i.pendingOrders, i.pendingWithdrawals);
  const unready = positionKeys(
    i.pendingOrders.filter((g) => !isCollectable(g, system)),
    i.pendingWithdrawals.filter((g) => !g.owned.isReady),
  );
  for (const p of s.positions) {
    const key = `${p.txHash}/${p.direction}`;
    expect(p.progress).toBeGreaterThanOrEqual(0);
    expect(p.progress).toBeLessThanOrEqual(1);
    expect(p.collectable === "all").toBe(!pending.has(key));
    if (p.collectable === "all") {
      expect(p.progress).toBe(1);
    } else if (!unready.has(key)) {
      // Held back only by full shares: it waits for a later transaction, not the bot.
      expect(BigInt(p.readyAt.getTime())).toBeLessThanOrEqual(TIP_MS);
      expect(p.isLate).toBe(false);
    }
  }
}

describe("projectState properties", { timeout: 15_000 }, () => {
  // One run checks every invariant, since building a flood costs more than checking it.
  it("splits, caps, conserves and dates any account, floods past every share included", () => {
    fc.assert(
      fc.property(floodArb, (input) => {
        const projected = project(input);
        expectSplit(input, projected);
        // Each kind within its share; with the up to 90 inputs a plan spends itself
        // (sdk/docs/transaction_limits.md), within the 2,048 an xUDT transaction holds.
        const { i } = projected;
        const ickb = i.cells.filter((c) => c.cellOutput.type !== undefined).length;
        expect(i.cells.length - ickb).toBeLessThanOrEqual(MAX_OFFERED_PLAIN_CELLS);
        expect(ickb).toBeLessThanOrEqual(MAX_OFFERED_ICKB_CELLS);
        expect(i.receipts.length).toBeLessThanOrEqual(MAX_OFFERED_RECEIPTS);
        expect(i.availableOrders.length).toBeLessThanOrEqual(MAX_COLLECTED_ORDERS);
        expect(i.readyWithdrawals.length).toBeLessThanOrEqual(DAO_HEADER_INDEX_LIMIT);
        expect(
          2 * i.availableOrders.length +
            2 * i.readyWithdrawals.length +
            i.receipts.length +
            i.cells.length,
        ).toBeLessThanOrEqual(2048 - 90);
        expectConserved(input, projected);
        expectPositions(projected);
      }),
      // Shrinking a flood takes minutes, and mutation testing pays it for every mutant this
      // kills: past the limit, fast-check reports the failure as shrunk so far, with its
      // seed. A passing run takes under 2 s.
      { plugins: [fc.interruptAfterTimeLimit(5_000)] },
    );
  });

  // Lateness is per order and never comes from a share, so small accounts reach it, cheaply.
  // Fails on this base: a late order beside a withdrawal claiming after the tip reads late
  // with a future readyAt. Drop `.fails` with "fix(sdk): read a position as late only once
  // its own date has passed".
  it.fails("calls a position late only once its date has passed", () => {
    fc.assert(
      fc.property(
        accountArb(<T>(_: number, item: fc.Arbitrary<T>) =>
          fc.array(item, { maxLength: 3 }),
        ),
        (input) => {
          const late = project(input).s.positions.flatMap((p) =>
            p.collectable !== "all" && p.isLate ? [p.readyAt.getTime()] : [],
          );
          expect(late.filter((readyAt) => readyAt > Number(TIP_MS))).toEqual([]);
        },
      ),
    );
  });
});
