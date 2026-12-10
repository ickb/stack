/**
 * The bot over many tips against a simulated chain: each turn reads the chain through the
 * real projection, decides through the real `buildTransaction`, and its transaction is
 * applied before the next tip, while users place orders and deposit into or withdraw from
 * the pool between turns. Every turn must hold what the bot docs promise:
 *
 * - each fill returns its exchange value net of ten mining fees (node/docs/matching.md);
 * - no order is left whose whole fill gains and the balances left cover, short of the
 *   partial cap: a partial's rounding skip is the match property's (match_properties.ts);
 * - fills are paid from balances the transaction is offered, only a withdrawal chain may
 *   fail completion, and never for iCKB, and the transaction keeps the deployed scripts'
 *   limits (node/docs/policy.md, sdk/docs/transaction_limits.md);
 * - a withdrawal requests ready deposits only above the withdrawal line, keeps the retained
 *   iCKB, and takes a ring anchor only under stress (node/docs/rebalancing.md).
 *
 * A second property places one buy at the default fee, up to the fixed 10M CKB buy limit,
 * before a funded bot alone with it, and fills it within two turns plus one per whole
 * deposit it asked. The estimate's bound, one turn fewer
 * (sdk/docs/pool_maturity_estimates.md#a-buyer-ckb-to-ickb), assumes the bot already holds
 * the iCKB for the part under a deposit; one holding less spends its first turn depositing,
 * and the date passes by that turn, as the doc allows. Shrunk counterexample to the
 * estimate's bound: an empty bot and a 1,000 CKB buy, filled at the second turn. At most
 * about 100 turns for 10M CKB still sit far inside the about 250 the default fee's margin
 * lasts (sdk/docs/transaction_completion.md#the-buy-limit).
 *
 * The simulation keeps the DAO accumulated rate fixed within a run, so deposits earn no
 * interest and the exchange ratio holds still; one tip is one ten-minute turn, 24 to an
 * epoch. The bot holds a few cells, so the input shares never bind. Completion is a stub
 * that spends every offered cell and funds the iCKB, the outputs and a fee priced without
 * witnesses as the SDK's does, refusing what they cannot cover and more outputs than the
 * DAO script accepts.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { headerLike, script, StubClient } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CompleteTransactionResult } from "../../../src/complete.ts";
import { DAO, ICKB_LOGIC, ICKB_UDT, ORDER, OWNED_OWNER } from "../../../src/constants.ts";
import { projectState, sumCkb } from "../../../src/conversion/projection.ts";
import type { AccountState, StateInternals } from "../../../src/conversion/types.ts";
import { ringSurplusDepositFilter } from "../../../src/conversion/withdrawal_ring.ts";
import {
  BOT_LOCK_UP,
  DAO_DEPOSIT_DATA,
  DAO_HEADER_INDEX_LIMIT,
  DAO_OUTPUT_LIMIT,
} from "../../../src/dao.ts";
import { internalsOf } from "../../../src/internal.ts";
import {
  readyDeposits,
  receiptCell,
  receiptPhase2Capacity,
  type DepositCell,
} from "../../../src/logic.ts";
import { OrderCell, OrderGroup } from "../../../src/order/cells.ts";
import { quoteOrder } from "../../../src/order/conversion.ts";
import { partialOrderFee } from "../../../src/order/fee.ts";
import { OrderMatcher } from "../../../src/order/matcher.ts";
import {
  depositBlockNumberOf,
  ownedOutPoint,
  WithdrawalGroup,
  withdrawalRequestCell,
} from "../../../src/owned_owner.ts";
import {
  addChange,
  ckbFromUdt,
  exchangeRatioAt,
  ICKB_DEPOSIT_CAP,
  ickbValue,
  inputBalance,
  minimumXudtCellCapacity,
} from "../../../src/udt.ts";
import { MAX_MATCH_PARTIALS } from "../../src/bot/match.ts";
import { ICKB_RETAIN, ICKB_WITHDRAW_ABOVE } from "../../src/bot/policy.ts";
import { buildTransaction } from "../../src/bot/transaction.ts";
import type { Runtime } from "../../src/bot/types.ts";
import { CKB_RESERVE, spendableCkb } from "../../src/shared/reserve.ts";
import { botRuntime, orderGroup } from "./fixtures/bot.ts";

type ValueOf<A> = A extends fc.Arbitrary<infer T> ? T : never;

const seedText = process.env["VITEST_FC_SEED"];
const seed = seedText === undefined ? {} : { seed: Number(seedText) };

// `botRuntime()`'s primary lock.
const CHANGE_LOCK = script("11");
const FEE_RATE = 1000n;
const TURNS_PER_EPOCH = 24;
const CYCLE_TURNS = 180 * TURNS_PER_EPOCH;
// The iCKB xUDT script's input bound (sdk/docs/transaction_limits.md).
const MAX_INPUTS = 2048;
const FILL_COST_FEES = 10n;

const arArb = fc.bigInt({ min: 10n ** 16n, max: 12n * 10n ** 15n });
const startArb = fc.nat({ max: CYCLE_TURNS - 1 });
// Pool deposits made over the cycle before the run starts, by their offset in it.
const poolArb = fc.array(fc.nat({ max: CYCLE_TURNS - 1 }), {
  maxLength: 80,
  size: "max",
});
// Order fees in parts per billion: the SDK's default 0.01%, or any margin under twice it,
// down to the few shannons where ten mining fees decide a small fill.
const FEE_BASE = 10n ** 9n;
const DEFAULT_FEE = 100_000n;
const priceFeeArb = fc.oneof(
  fc.constant(DEFAULT_FEE),
  fc.bigInt({ min: 0n, max: 2n * DEFAULT_FEE }),
  fc.bigInt({ min: 0n, max: 100n }),
);

const eventArb = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constantFrom("buy" as const, "sell" as const),
      amount: fc.bigInt({ min: 1000n, max: 400_000n }),
      fee: priceFeeArb,
    }),
    weight: 4,
  },
  { arbitrary: fc.record({ kind: fc.constant("deposit" as const) }), weight: 1 },
  {
    arbitrary: fc.record({ kind: fc.constant("withdraw" as const), pick: fc.nat() }),
    weight: 1,
  },
);

const marketArb = fc.record({
  ar: arArb,
  start: startArb,
  pool: poolArb,
  ckb: fc.bigInt({ min: 100n, max: 3_000_000n }),
  ickb: fc.bigInt({ min: 0n, max: 400_000n }),
  turns: fc.array(fc.array(eventArb, { maxLength: 2 }), {
    minLength: 1,
    maxLength: 120,
    size: "max",
  }),
});

const buyerArb = fc.record({
  ar: arArb,
  start: startArb,
  pool: poolArb,
  // Under the withdrawal line, so the bot only sells and refills.
  ickb: fc.bigInt({ min: 0n, max: 120_000n }),
  amount: fc.oneof(
    fc.bigInt({ min: 1000n, max: 1_000_000n }),
    fc.bigInt({ min: 1000n, max: 10_000_000n }),
  ),
});

// Under two seconds alone; coverage slows it several times, past the default timeout.
describe("the bot over a simulated chain", { timeout: 30_000 }, () => {
  it("keeps every turn's promises among random buyers, sellers and pool moves", async () => {
    await fc.assert(
      fc.asyncProperty(marketArb, async (run) => {
        const chain = new Chain(run.ar);
        const t0 = chain.open(run);
        for (const [offset, events] of run.turns.entries()) {
          const t = t0 + offset;
          for (const event of events) {
            chain.userEvent(event, t);
          }
          expectTurnKept(await chain.turn(t));
        }
      }),
      { numRuns: 30, ...seed },
    );
  });

  it("fills a lone buy within two turns plus one per whole deposit it asked", async () => {
    await fc.assert(
      fc.asyncProperty(buyerArb, async (run) => {
        const chain = new Chain(run.ar);
        // Funded: two deposits of CKB beside the reserve, more than a refill needs.
        const depositCost = chain.depositCapacity + receiptPhase2Capacity(CHANGE_LOCK);
        const t0 = chain.open({
          ...run,
          ckb: (2n * depositCost + CKB_RESERVE) / ccc.One,
        });
        const amount = run.amount * ccc.One;
        chain.userEvent({ kind: "buy", amount: run.amount, fee: DEFAULT_FEE }, t0);
        const promised = 2n + amount / chain.depositCapacity;
        let turns = 0n;
        while (chain.hasBuyer()) {
          expect(turns).toBeLessThan(promised);
          expectTurnKept(await chain.turn(t0 + Number(turns)));
          turns += 1n;
        }
      }),
      {
        numRuns: 15,
        // The estimate's bound fails here by the one deposit turn; this bound is exact.
        examples: [[{ ar: 10n ** 16n, start: 0, pool: [], ickb: 0n, amount: 1000n }]],
        ...seed,
      },
    );
  });
});

type Kind = "order" | "deposit" | "request" | "plain" | "udt" | "receipt" | "owner";

/**
 * Who holds a cell: the order script, the pool, a withdrawal request, or the bot. Anything
 * else is value the bot gave away, which fails the run.
 */
function kindOf({ cellOutput: { lock, type } }: ccc.Cell): Kind {
  if (lock.eq(ORDER) && type?.eq(ICKB_UDT) === true) {
    return "order";
  }
  if (type?.eq(DAO) === true && lock.eq(ICKB_LOGIC)) {
    return "deposit";
  }
  if (type?.eq(DAO) === true && lock.eq(OWNED_OWNER)) {
    return "request";
  }
  if (lock.eq(CHANGE_LOCK)) {
    if (type === undefined) {
      return "plain";
    }
    for (const [kind, typeScript] of [
      ["udt", ICKB_UDT],
      ["receipt", ICKB_LOGIC],
      ["owner", OWNED_OWNER],
    ] as const) {
      if (type.eq(typeScript)) {
        return kind;
      }
    }
  }
  throw new Error(`An output no one in the simulation holds: ${lock.toHex()}`);
}

interface Live {
  cell: ccc.Cell;
  block: number;
}

/** The order's master, origin and mint header, which its cell alone doesn't carry. */
interface OrderMeta {
  master: ccc.Cell;
  origin: OrderCell;
  header: ccc.ClientBlockHeader;
}

/** What a turn read, the transaction it committed (empty for none), and its completions. */
interface Turn {
  state: StateInternals;
  tx: ccc.Transaction;
  attempts: Attempt[];
}

interface Attempt {
  kind: "deposit" | "withdraw" | "none";
  reason?: string;
}

/** Live cells by out point, one block per turn, at a fixed DAO accumulated rate. */
class Chain {
  public readonly depositCapacity: bigint;
  private readonly live = new Map<string, Live>();
  private readonly orders = new Map<string, OrderMeta>();
  private readonly headers = new Map<number, ccc.ClientBlockHeader>();
  private readonly exchangeRatio: ReturnType<typeof exchangeRatioAt>;
  private readonly ar: bigint;
  private mints = 0n;

  constructor(ar: bigint) {
    this.ar = ar;
    this.exchangeRatio = exchangeRatioAt(this.header(0));
    this.depositCapacity = ckbFromUdt(ICKB_DEPOSIT_CAP, this.exchangeRatio);
  }

  /** Seeds the pool and the bot's two cells; returns the first turn's tip. */
  public open({
    start,
    pool,
    ckb,
    ickb,
  }: {
    start: number;
    pool: number[];
    ckb: bigint;
    ickb: bigint;
  }): number {
    for (const offset of pool) {
      this.mintDeposit(start + offset);
    }
    this.add(
      ccc.Cell.from({
        outPoint: { txHash: this.mintHash(), index: 0n },
        cellOutput: { capacity: ckb * ccc.One, lock: CHANGE_LOCK },
        outputData: "0x",
      }),
      0,
    );
    this.add(
      ccc.Cell.from({
        outPoint: { txHash: this.mintHash(), index: 0n },
        cellOutput: {
          capacity: minimumXudtCellCapacity(CHANGE_LOCK),
          lock: CHANGE_LOCK,
          type: ICKB_UDT,
        },
        outputData: ccc.numLeToBytes(ickb * ccc.One, 16),
      }),
      0,
    );
    return start + CYCLE_TURNS;
  }

  public userEvent(event: ValueOf<typeof eventArb>, block: number): void {
    switch (event.kind) {
      case "deposit":
        this.mintDeposit(block);
        return;
      case "withdraw": {
        const deposits = [...this.live].filter(
          ([, { cell }]) => kindOf(cell) === "deposit",
        );
        const picked = deposits[event.pick % Math.max(deposits.length, 1)];
        if (picked !== undefined) {
          this.live.delete(picked[0]);
        }
        return;
      }
      case "buy":
      case "sell": {
        const isCkb2Udt = event.kind === "buy";
        const amount = event.amount * ccc.One;
        const quote = quoteOrder(this.exchangeRatio, isCkb2Udt, amount, {
          fee: event.fee,
          feeBase: FEE_BASE,
        });
        const group =
          quote.ok &&
          orderGroup({
            byte: "00",
            txHash: this.mintHash(),
            ckb: isCkb2Udt ? amount : 0n,
            udt: isCkb2Udt ? 0n : amount,
            info: quote.info,
          });
        if (group === false || group === undefined) {
          return;
        }
        const { order, master } = group;
        this.orders.set(order.cell.outPoint.toHex(), {
          master,
          origin: order,
          header: this.header(block),
        });
        this.add(order.cell, block);
      }
    }
  }

  public hasBuyer(): boolean {
    for (const { cell, block } of this.live.values()) {
      if (
        kindOf(cell) === "order" &&
        OrderCell.tryFrom(cell, BigInt(block))?.isCkb2UdtMatchable() === true
      ) {
        return true;
      }
    }
    return false;
  }

  /** One bot turn at tip `t`: read, decide, and commit in the next block. */
  public async turn(t: number): Promise<Turn> {
    const state = this.read(t);
    const attempts: Attempt[] = [];
    const result = await buildTransaction(
      botRuntime({ completeTransaction: completion(attempts) }),
      state,
    );
    const tx = result.kind === "built" ? result.tx : ccc.Transaction.default();
    this.apply(tx, t + 1);
    return { state, tx, attempts };
  }

  /** What the bot's state read would project at tip `t`. */
  private read(t: number): StateInternals {
    const tip = this.header(t);
    const account: AccountState = {
      capacityCells: [],
      nativeUdtCells: [],
      receipts: [],
      withdrawalGroups: [],
    };
    const poolDeposits: DepositCell[] = [];
    const orderBook: OrderGroup[] = [];
    for (const [key, { cell, block }] of this.live) {
      const header = this.header(block);
      switch (kindOf(cell)) {
        case "order": {
          const order = OrderCell.tryFrom(cell, BigInt(block));
          const meta = this.orders.get(key);
          if (order === undefined || meta === undefined) {
            throw new Error(`Unreadable order ${key}`);
          }
          const { ckbToUdt, udtToCkb } = order.data.info;
          if (!order.isMatchable()) {
            // Its owner collects a fulfilled order.
            this.live.delete(key);
          } else if (
            // The state read's book: every order past par (sdk/src/state.ts).
            (order.isCkb2UdtMatchable() && ckbToUdt.compare(this.exchangeRatio) < 0) ||
            (order.isUdt2CkbMatchable() && udtToCkb.compare(this.exchangeRatio) > 0)
          ) {
            orderBook.push(new OrderGroup(meta.master, order, meta.origin, meta.header));
          }
          break;
        }
        case "deposit":
          poolDeposits.push(depositOf(cell, header, tip));
          break;
        case "plain":
          account.capacityCells.push(cell);
          break;
        case "udt":
          account.nativeUdtCells.push(cell);
          break;
        case "receipt":
          account.receipts.push(receiptCell(cell, header));
          break;
        case "owner": {
          const owned = this.live.get(ownedOutPoint(cell).toHex());
          if (owned === undefined) {
            throw new Error(`Owner marker ${key} without its request`);
          }
          const depositHeader = this.header(Number(depositBlockNumberOf(owned.cell)));
          account.withdrawalGroups.push(
            new WithdrawalGroup(
              withdrawalRequestCell(
                owned.cell,
                depositHeader,
                this.header(owned.block),
                tip,
              ),
              cell,
            ),
          );
          break;
        }
        case "request":
          // Read through its owner marker.
          break;
      }
    }
    return internalsOf(
      projectState(
        {
          feeRate: FEE_RATE,
          tip,
          exchangeRatio: this.exchangeRatio,
          depositCapacity: this.depositCapacity,
          orderBook,
          poolDeposits,
          lockUp: BOT_LOCK_UP,
          apyPercent: 0,
        },
        account,
        [],
        CHANGE_LOCK,
      ),
    );
  }

  /** Spends the inputs and adds the outputs; a matched order keeps its master and origin. */
  private apply(tx: ccc.Transaction, block: number): void {
    const txHash = tx.hash();
    const spentOrders = tx.inputs.map(({ previousOutput }) => {
      const key = previousOutput.toHex();
      if (!this.live.delete(key)) {
        throw new Error(`Input ${key} is not live`);
      }
      return this.orders.get(key);
    });
    for (const [index, cellOutput] of tx.outputs.entries()) {
      const cell = ccc.Cell.from({
        outPoint: { txHash, index: BigInt(index) },
        cellOutput,
        outputData: tx.outputsData[index] ?? "0x",
      });
      if (kindOf(cell) === "order") {
        // addMatch puts each matched order's output at its input's index.
        const meta = spentOrders[index];
        if (meta === undefined) {
          throw new Error(`Order output ${String(index)} without its input`);
        }
        this.orders.set(cell.outPoint.toHex(), meta);
      }
      this.add(cell, block);
    }
  }

  private add(cell: ccc.Cell, block: number): void {
    this.live.set(cell.outPoint.toHex(), { cell, block });
  }

  private mintDeposit(block: number): void {
    this.add(
      ccc.Cell.from({
        outPoint: { txHash: this.mintHash(), index: 0n },
        cellOutput: { capacity: this.depositCapacity, lock: ICKB_LOGIC, type: DAO },
        outputData: DAO_DEPOSIT_DATA,
      }),
      block,
    );
  }

  private mintHash(): ccc.Hex {
    this.mints += 1n;
    return ccc.hexFrom(ccc.numBeToBytes((1n << 128n) + this.mints, 32));
  }

  /** Block `n`: ten minutes after the one before, 24 to an epoch, its hash the turn's seed. */
  private header(n: number): ccc.ClientBlockHeader {
    let header = this.headers.get(n);
    if (header === undefined) {
      const turn = BigInt(n);
      const perEpoch = BigInt(TURNS_PER_EPOCH);
      header = headerLike({
        number: turn,
        hash: ccc.hexFrom(ccc.numBeToBytes(turn * 0x9e_37_79_b9n + 1n, 32)),
        epoch: [turn / perEpoch, turn % perEpoch, perEpoch],
        timestamp: turn * 600_000n,
        dao: { c: 0n, ar: this.ar, s: 0n, u: 0n },
      });
      this.headers.set(n, header);
    }
    return header;
  }
}

/** A pool deposit as `findDeposits` values it at the tip. */
function depositOf(
  cell: ccc.Cell,
  header: ccc.ClientBlockHeader,
  tip: ccc.ClientBlockHeader,
): DepositCell {
  return {
    cell,
    header,
    claimEpoch: ccc.calcDaoClaimEpoch(header, tip),
    ckbValue:
      cell.cellOutput.capacity + ccc.calcDaoProfit(cell.capacityFree, header, tip),
    udtValue: ickbValue(cell.capacityFree, header),
  };
}

/**
 * Completion as the SDK's: every offered cell spent, iCKB then CKB funded, the fee priced
 * on the size, and refused past the DAO output limit. Each attempt is recorded by its core.
 */
function completion(attempts: Attempt[]): Runtime["completeTransaction"] {
  const client = new StubClient();
  return async (txLike, state): Promise<CompleteTransactionResult> => {
    const tx = ccc.Transaction.from(txLike).clone();
    const kind = coreOf(tx);
    const done = await fund(tx, state, client);
    attempts.push({ kind, ...(done.ok ? {} : { reason: done.reason }) });
    return done;
  };
}

function coreOf(tx: ccc.Transaction): Attempt["kind"] {
  if (tx.outputs.some(({ lock }) => lock.eq(ICKB_LOGIC))) {
    return "deposit";
  }
  return tx.outputs.some(({ lock }) => lock.eq(OWNED_OWNER)) ? "withdraw" : "none";
}

async function fund(
  tx: ccc.Transaction,
  state: StateInternals,
  client: ccc.Client,
): Promise<CompleteTransactionResult> {
  const spent = new Set(tx.inputs.map(({ previousOutput }) => previousOutput.toHex()));
  for (const cell of state.cells) {
    if (!spent.has(cell.outPoint.toHex())) {
      tx.addInput(cell);
    }
  }
  const ickb = await inputBalance(tx, client, [...state.receipts, ...state.poolDeposits]);
  const required = tx.getOutputsUdtBalance(ICKB_UDT);
  if (ickb < required) {
    return { ok: false, reason: "insufficient-ickb" };
  }
  addChange(tx, state.changeLock, ickb - required);
  const change = ccc.CellOutput.from({ lock: state.changeLock }, "0x");
  tx.addOutput(change, "0x");
  // At a fixed accumulated rate a withdrawal earns nothing, so inputs are their capacity.
  const inputs = tx.inputs.reduce(
    (sum, { cellOutput }) => sum + (cellOutput?.capacity ?? 0n),
    0n,
  );
  const fee = tx.estimateFee(state.feeRate);
  const excess = inputs - tx.getOutputsCapacity() - fee;
  if (excess < 0n) {
    return {
      ok: false,
      reason: "insufficient-capacity",
      cause: new ccc.ErrorTransactionInsufficientCapacity(-excess),
    };
  }
  change.capacity += excess;
  if (usesDao(tx) && tx.outputs.length > DAO_OUTPUT_LIMIT) {
    return { ok: false, reason: "dao-output-limit" };
  }
  return { ok: true, tx, networkFee: fee };
}

function usesDao(tx: ccc.Transaction): boolean {
  return [
    ...tx.inputs.map(({ cellOutput }) => cellOutput?.type),
    ...tx.outputs.map(({ type }) => type),
  ].some((type) => type?.eq(DAO) === true);
}

/** The match's running balances: what it may still pay from, and the orders it filled. */
interface Fills {
  ckb: bigint;
  udt: bigint;
  filled: Set<string>;
}

/** The per-turn promises, on the state the turn read and the transaction it committed. */
function expectTurnKept({ state, tx, attempts }: Turn): void {
  // Matches and deposits are sized to keep the reserve for completion, so an account
  // offering it funds them; under it, the account is underfunded and skips until funded
  // (node/docs/policy.md#why-the-reserve-isnt-a-final-check).
  const funded = state.ckbConvertible >= CKB_RESERVE;
  for (const { kind, reason } of attempts) {
    if (reason !== undefined) {
      expect(reason).not.toBe("insufficient-ickb");
      expect(funded ? kind : "withdraw").toBe("withdraw");
    }
  }
  const fills = expectGainingFills(state, tx);
  // The partial cap keeps the orders far under the 330 the order script holds.
  expect(fills.filled.size).toBeLessThanOrEqual(MAX_MATCH_PARTIALS);
  expect(tx.inputs.length).toBeLessThanOrEqual(MAX_INPUTS);
  expect(
    tx.inputs.filter(({ cellOutput }) => cellOutput?.lock.eq(OWNED_OWNER) === true)
      .length,
  ).toBeLessThanOrEqual(DAO_HEADER_INDEX_LIMIT);
  expect(usesDao(tx) ? tx.outputs.length : 0).toBeLessThanOrEqual(DAO_OUTPUT_LIMIT);
  if (fills.filled.size < MAX_MATCH_PARTIALS) {
    expectNoStall(state, fills);
  }
  expectWithdrawalRules(state, tx, fills);
}

/**
 * Each fill, in the order taken, returns more than its cost and is paid from what the
 * balances hold after the fills before it.
 */
function expectGainingFills(state: StateInternals, tx: ccc.Transaction): Fills {
  const { ckbScale, udtScale } = state.exchangeRatio;
  const cost = fillCost(state);
  const book = new Map(
    state.orderBook.map((group) => [group.order.cell.outPoint.toHex(), group]),
  );
  // What the match may pay from: the offered CKB above the reserve and the offered iCKB.
  const fills: Fills = {
    ckb: spendableCkb(state.ckbConvertible),
    udt: state.ickbConvertible,
    filled: new Set(),
  };
  for (const [index, { previousOutput }] of tx.inputs.entries()) {
    const key = previousOutput.toHex();
    const group = book.get(key);
    // addMatch puts each order's output at its input's index.
    const out = tx.outputs[index];
    if (group === undefined || out === undefined) {
      continue;
    }
    const ckbDelta = group.order.cell.cellOutput.capacity - out.capacity;
    const udtDelta = group.udtValue - ccc.udtBalanceFrom(tx.outputsData[index] ?? "0x");
    expect(ckbDelta * ckbScale + udtDelta * udtScale).toBeGreaterThan(cost);
    fills.ckb += ckbDelta;
    fills.udt += udtDelta;
    expect(fills.ckb >= 0n && fills.udt >= 0n).toBe(true);
    fills.filled.add(key);
  }
  return fills;
}

/** No order is left whose whole fill gains and the balances left cover. */
function expectNoStall(state: StateInternals, { ckb, udt, filled }: Fills): void {
  const { ckbScale, udtScale } = state.exchangeRatio;
  const fee = partialOrderFee(state.orderBook, state.feeRate);
  const cost = fillCost(state);
  const stalled = state.orderBook
    .filter((group) => !filled.has(group.order.cell.outPoint.toHex()))
    .flatMap((group) =>
      [true, false].flatMap((isCkb2Udt) => {
        const matcher = OrderMatcher.from(group, isCkb2Udt, fee);
        if (matcher === undefined) {
          return [];
        }
        const whole = matcher.match(matcher.bMaxMatch);
        const gains = whole.ckbDelta * ckbScale + whole.udtDelta * udtScale > cost;
        const covered = (isCkb2Udt ? udt : ckb) >= matcher.bMaxMatch;
        return gains && covered
          ? [{ order: group.order.cell.outPoint.toHex(), isCkb2Udt }]
          : [];
      }),
    );
  expect(stalled).toEqual([]);
}

/**
 * A withdrawal requests ready deposits, never beside a deposit, only above the withdrawal
 * line, keeps the retained iCKB, and takes a ring anchor only under stress.
 */
function expectWithdrawalRules(
  state: StateInternals,
  tx: ccc.Transaction,
  { ckb, udt }: Fills,
): void {
  const deposits = tx.outputs.filter(({ lock }) => lock.eq(ICKB_LOGIC)).length;
  expect(deposits).toBeLessThanOrEqual(1);
  const spent = new Set(tx.inputs.map(({ previousOutput }) => previousOutput.toHex()));
  const requested = state.poolDeposits.filter(({ cell }) =>
    spent.has(cell.outPoint.toHex()),
  );
  if (requested.length === 0) {
    return;
  }
  expect(deposits).toBe(0);
  const ickbAfterMatch = state.ickbAvailable + udt - state.ickbConvertible;
  const ckbAfterMatch = state.ckbAvailable + ckb - spendableCkb(state.ckbConvertible);
  const stress =
    ckbAfterMatch + sumCkb(state.pendingWithdrawals) <
    state.depositCapacity + receiptPhase2Capacity(state.changeLock);
  const ready = readyDeposits(state.poolDeposits, state.tip, BOT_LOCK_UP);
  const isSurplus = ringSurplusDepositFilter(state.poolDeposits, ready);
  expect(ickbAfterMatch).toBeGreaterThan(ICKB_WITHDRAW_ABOVE);
  expect(
    ickbAfterMatch - requested.reduce((sum, { udtValue }) => sum + udtValue, 0n),
  ).toBeGreaterThanOrEqual(ICKB_RETAIN);
  for (const deposit of requested) {
    expect(ready).toContain(deposit);
    expect(stress || isSurplus(deposit)).toBe(true);
  }
}

/** Ten mining fees of one fill, in the exchange value's unit (node/docs/matching.md). */
function fillCost({ orderBook, feeRate, exchangeRatio }: StateInternals): bigint {
  return FILL_COST_FEES * partialOrderFee(orderBook, feeRate) * exchangeRatio.ckbScale;
}
