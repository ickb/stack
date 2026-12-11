/**
 * The bot's match search against brute force over the contract oracle, on small books:
 * every fill it takes is one the contract accepts, the balances pay and the fill policy
 * admits, and once it stops no order left on the book has an admissible fill that gains,
 * at any payment the balances cover, but for the rounding skip `matchTurn` documents.
 *
 * The policy brute force applies is the one `matchTurn` documents: each fill gains on its
 * own after ten fees, is paid from the balances the previous fills left, and a partial
 * leaves at least the order's own minimum match. It tries every payment, not just the one
 * the bot sizes, and every take the contract accepts for it. An order may go unfilled only
 * when the payment the bot sizes nets at most zero and every smaller one that gains nets
 * less than one base unit of the asset that rounds.
 *
 * Amounts are shannons and iCKB base units; an exchange ratio of 2:3 values one shannon at 2
 * and one iCKB base unit at 3, so the unit is worth 1.5 shannons.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import {
  oracleFills,
  validateMatch,
  type OracleFill,
  type OracleInfo,
} from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { partialOrderFee } from "../../../src/order/fee.ts";
import { fillCost } from "../../../src/order/fill.ts";
import { Info } from "../../../src/order/info.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import type { ExchangeRatio } from "../../../src/utils/utils.ts";
import { MAX_MATCH_PARTIALS, matchTurn } from "../../src/bot/match.ts";
import { orderGroup } from "./fixtures/bot.ts";

type ValueOf<A> = A extends fc.Arbitrary<infer T> ? T : never;

const seedText = process.env["VITEST_FC_SEED"];
const runs = {
  numRuns: 2000,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
};

// Small scales and amounts keep brute force cheap and make exact ties common: a fill whose
// value equals its cost, two orders at one price, a payment equal to a balance.
const scaleArb = fc.bigInt({ min: 1n, max: 4n });
const ratioArb = fc.record({ ckbScale: scaleArb, udtScale: scaleArb });
const amountArb = fc.bigInt({ min: 0n, max: 12n });
// Mostly balances near one order's size, so a balance often equals a completion payment.
const balanceArb = fc.oneof(
  { arbitrary: fc.bigInt({ min: 0n, max: 4n }), weight: 2 },
  { arbitrary: fc.bigInt({ min: 0n, max: 12n }), weight: 2 },
  { arbitrary: fc.bigInt({ min: 0n, max: 40n }), weight: 1 },
);

const orderArb = fc.record({
  side: fc.constantFrom("buyer", "seller", "dual"),
  ckbToUdt: ratioArb,
  udtToCkb: ratioArb,
  ckb: amountArb,
  udt: amountArb,
  ckbMinMatchLog: fc.integer({ min: 0, max: 4 }),
});

const turnArb = fc.record({
  // A twin repeats an order's terms in another cell: an exact tie between two fills.
  book: fc.array(fc.tuple(orderArb, fc.boolean()), { minLength: 1, maxLength: 3 }),
  ckb: balanceArb,
  udt: balanceArb,
  exchangeRatio: ratioArb,
  // A mining fee of 0, 1 or 2 shannons per fill on these cells; mostly none, so a fill's
  // net often lands within one rounding unit of zero.
  feeRate: fc.oneof(
    { arbitrary: fc.constant(0n), weight: 3 },
    { arbitrary: fc.constantFrom(1n, 4n), weight: 1 },
  ),
  seed: fc.integer({ min: 0, max: 0xff_ff_ff_ff }),
});

/**
 * Books where the bot skips an order by the documented rounding rule: the contract rounds
 * each take down to whole units, so the largest payment the balances cover nets zero while
 * a smaller one gains, by less than one base unit of the asset that rounds.
 */
const SKIPS: Array<[ValueOf<typeof turnArb>]> = [
  // A buyer gives 2 shannons per iCKB base unit, worth 1.5 shannons: the whole fill, 3
  // shannons for 2 units, nets 0; 2 shannons for 1 unit nets 0.5 shannon.
  [skip("buyer", { ckbScale: 1n, udtScale: 2n }, 3n, { ckb: 0n, udt: 2n }, 2n, 3n)],
  // A seller gives 2 iCKB base units per 3 shannons, a unit worth 2 shannons: paying 4
  // shannons takes 2 units and nets 0; paying 3 takes the same 2 and nets 1 shannon.
  [skip("seller", { ckbScale: 2n, udtScale: 3n }, 4n, { ckb: 4n, udt: 0n }, 1n, 2n)],
  // A buyer gives 4 shannons per iCKB base unit, worth 3 shannons: the whole fill, 9
  // shannons for 3 units, nets 0; 8 shannons for 2 units nets 2 shannons, more than one
  // shannon but less than the unit.
  [skip("buyer", { ckbScale: 1n, udtScale: 4n }, 9n, { ckb: 0n, udt: 3n }, 1n, 3n)],
];

/** A one-order book at no fee, the order holding `amount` of what it gives. */
function skip(
  side: "buyer" | "seller",
  ratio: { ckbScale: bigint; udtScale: bigint },
  amount: bigint,
  balances: { ckb: bigint; udt: bigint },
  ckbScale: bigint,
  udtScale: bigint,
): ValueOf<typeof turnArb> {
  const unit = { ckbScale: 1n, udtScale: 1n };
  return {
    book: [
      [
        {
          side,
          ckbToUdt: side === "buyer" ? ratio : unit,
          udtToCkb: side === "seller" ? ratio : unit,
          ckb: side === "buyer" ? amount : 0n,
          udt: side === "seller" ? amount : 0n,
          ckbMinMatchLog: 0,
        },
        false,
      ],
    ],
    ...balances,
    exchangeRatio: { ckbScale, udtScale },
    feeRate: 0n,
    seed: 0,
  };
}

describe("matchTurn versus brute force over the contract", () => {
  // About 1.2 s alone, yet up to 5.7 s under a busy host, past Vitest's 5 s default. The
  // timeout only guards against a hang, at about twice the worst seen.
  it("takes only admissible gaining fills and stops only when none is left but a rounding skip", () => {
    fc.assert(
      fc.property(turnArb, (turn) => {
        expect(missedFills(turn)).toEqual([]);
      }),
      { ...runs, examples: SKIPS },
    );
  }, 10_000);
});

/**
 * Runs one turn, checks every fill it takes against brute force, and returns the gaining
 * fills it left on the book.
 */
function missedFills({
  book,
  ckb,
  udt,
  exchangeRatio,
  feeRate,
  seed,
}: ValueOf<typeof turnArb>): Array<{
  order: string;
  isCkb2Udt: boolean;
  payment: bigint;
  net: bigint;
}> {
  const orders = book.flatMap(([spec, twin], index) =>
    (twin ? [spec, spec] : [spec]).flatMap(
      (terms, copy) =>
        orderOf((2 * index + copy).toString(16).padStart(2, "0"), terms) ?? [],
    ),
  );
  const match = matchTurn({ orders, ckb, udt, exchangeRatio, feeRate, seed });
  const cost = fillCost(partialOrderFee(orders, feeRate), exchangeRatio);
  const balances = { ckb, udt };
  const filled = new Set<OrderGroup>();

  for (const { group, ckbOut, udtOut } of match.partials) {
    const { order } = group;
    expect(filled.has(group)).toBe(false);
    filled.add(group);
    const isCkb2Udt = ckbOut < order.ckbValue;
    const payment = isCkb2Udt ? udtOut - order.udtValue : ckbOut - order.ckbValue;
    const take = isCkb2Udt ? order.ckbValue - ckbOut : order.udtValue - udtOut;
    expect(
      validateMatch(
        stateOf(group),
        {
          ckb: ckbOut,
          udt: udtOut,
          ckbUnoccupied: ckbOut - order.ckbValue + order.ckbUnoccupied,
        },
        infoOf(group),
      ),
    ).toBe("ok");
    expect(payment).toBeLessThanOrEqual(isCkb2Udt ? balances.udt : balances.ckb);
    const fills = fillsOf(group, isCkb2Udt);
    const completes = take === (isCkb2Udt ? order.ckbUnoccupied : order.udtValue);
    expect(admissible(fills, payment, completes)).toBe(true);
    expect(netOf(isCkb2Udt, payment, take, cost, exchangeRatio)).toBeGreaterThan(0n);
    balances.ckb += order.ckbValue - ckbOut;
    balances.udt += order.udtValue - udtOut;
  }
  expect(match.partials.length).toBeLessThanOrEqual(MAX_MATCH_PARTIALS);
  expect({ ckb: ckb + match.ckbDelta, udt: udt + match.udtDelta }).toEqual(balances);

  // An order left with an admissible gaining fill is one the bot missed, unless it is the
  // documented rounding skip: these books stay far below the partial cap.
  return orders
    .filter((group) => !filled.has(group))
    .flatMap((group) =>
      [true, false].flatMap((isCkb2Udt) => {
        const fills = fillsOf(group, isCkb2Udt);
        const balance = isCkb2Udt ? balances.udt : balances.ckb;
        const net = ({ payment, take }: OracleFill): bigint =>
          netOf(isCkb2Udt, payment, take, cost, exchangeRatio);
        const gaining = fills.filter(
          (fill) =>
            fill.payment <= balance &&
            admissible(fills, fill.payment, fill.completes) &&
            net(fill) > 0n,
        );
        const largest = fills.find(
          (fill) => fill.payment === largestPayment(fills, balance),
        );
        // The documented skip: the sized payment nets at most zero, and a smaller one gains
        // less than one base unit of the asset that rounds: what a completion overpays, or
        // what a partial takes.
        const unit =
          (largest?.completes ?? false) === isCkb2Udt
            ? exchangeRatio.udtScale
            : exchangeRatio.ckbScale;
        const skipped =
          (largest === undefined || net(largest) <= 0n) &&
          gaining.every((fill) => net(fill) < unit);
        return (skipped ? [] : gaining).map((fill) => ({
          order: group.order.cell.outPoint.txHash,
          isCkb2Udt,
          payment: fill.payment,
          net: net(fill),
        }));
      }),
    );
}

/** An order of the book, or none when its terms break the contract's encoding rules. */
function orderOf(
  byte: string,
  { side, ckbToUdt, udtToCkb, ckb, udt, ckbMinMatchLog }: ValueOf<typeof orderArb>,
): OrderGroup | undefined {
  return orderGroup({
    byte,
    ckb,
    udt,
    info: Info.from({
      ckbToUdt: side === "seller" ? Ratio.empty() : Ratio.from(ckbToUdt),
      udtToCkb: side === "buyer" ? Ratio.empty() : Ratio.from(udtToCkb),
      ckbMinMatchLog,
    }),
  });
}

function stateOf({ order }: OrderGroup): {
  ckb: bigint;
  udt: bigint;
  ckbUnoccupied: bigint;
} {
  return { ckb: order.ckbValue, udt: order.udtValue, ckbUnoccupied: order.ckbUnoccupied };
}

function infoOf({ order }: OrderGroup): OracleInfo {
  const { info } = order.data;
  const ratio = (r: Ratio): OracleInfo["ckbToUdt"] =>
    r.isEmpty() ? undefined : { ckbMul: r.ckbScale, udtMul: r.udtScale };
  return {
    ckbToUdt: ratio(info.ckbToUdt),
    udtToCkb: ratio(info.udtToCkb),
    ckbMinMatch: info.getCkbMinMatch(),
  };
}

const fillCache = new WeakMap<OrderGroup, Map<boolean, OracleFill[]>>();

/** Every payment's best take, up to the completion: 12 at a ratio of 4 stays below 64. */
function fillsOf(group: OrderGroup, isCkb2Udt: boolean): OracleFill[] {
  const byDirection = fillCache.get(group) ?? new Map<boolean, OracleFill[]>();
  fillCache.set(group, byDirection);
  const cached = byDirection.get(isCkb2Udt);
  if (cached !== undefined) {
    return cached;
  }
  const fills = oracleFills(stateOf(group), infoOf(group), isCkb2Udt, 64n);
  byDirection.set(isCkb2Udt, fills);
  return fills;
}

/**
 * The payment the bot sizes from a balance: the completion when the balance covers it,
 * else the largest partial that leaves the smallest partial payment; 0 when none.
 */
function largestPayment(fills: readonly OracleFill[], balance: bigint): bigint {
  const completion = fills.find((fill) => fill.completes)?.payment;
  if (completion !== undefined && balance >= completion) {
    return completion;
  }
  const minimum = fills.find((fill) => fill.partial)?.payment;
  return completion === undefined || minimum === undefined
    ? 0n
    : ccc.numMin(balance, completion - minimum);
}

/**
 * Whether the fill policy admits the payment: a completion, or a partial that leaves at
 * least the smallest partial payment the contract accepts.
 */
function admissible(
  fills: readonly OracleFill[],
  payment: bigint,
  completes: boolean,
): boolean {
  const fill = fills.find((candidate) => candidate.payment === payment);
  if (fill === undefined || fill.take === 0n) {
    return false;
  }
  if (completes) {
    return true;
  }
  const completion = fills.find((candidate) => candidate.completes)?.payment;
  const minimum = fills.find((candidate) => candidate.partial)?.payment;
  return (
    completion !== undefined && minimum !== undefined && payment <= completion - minimum
  );
}

/** A fill's exchange value net of its cost, valued as the bot values it. */
function netOf(
  isCkb2Udt: boolean,
  payment: bigint,
  take: bigint,
  cost: bigint,
  { ckbScale, udtScale }: ExchangeRatio,
): bigint {
  const [takeScale, paymentScale] = isCkb2Udt
    ? [ckbScale, udtScale]
    : [udtScale, ckbScale];
  return take * takeScale - payment * paymentScale - cost;
}
