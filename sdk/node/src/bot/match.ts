import { ccc } from "@ckb-ccc/core";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { partialOrderFee } from "../../../src/order/fee.ts";
import { OrderMatcher, type Match } from "../../../src/order/matcher.ts";
import type { ExchangeRatio } from "../../../src/utils/utils.ts";

import { fillCost, netOf, returnsCost } from "../../../src/order/fill.ts";
import { shuffled } from "../shared/shuffle.ts";

/**
 * Named bound on matched partials: the completion walk can shrink withdrawals to fit the
 * DAO output limit but never a fixed match, so the match keeps room for the rest. Each is
 * one input of the 90 a plan may add beside the projection's shares (sdk/src/conversion/
 * projection.ts).
 */
export const MAX_MATCH_PARTIALS = 58;

/** One turn's match and how it was chosen. */
export interface TurnMatch extends Match {
  /** Matchable order directions on the book, each probed at every step. */
  candidates: number;
  /** Directions whose fill returns its cost at full size, whether or not the balances pay it. */
  gains: number;
  /** The mining fee of one fill; a fill is taken only above ten of them. */
  fee: bigint;
  /** The shuffle seed, so the choice among equal fills can be replayed. */
  seed: number;
}

/**
 * The turn's match, one fill at a time: from the balances, take the fill that returns
 * most per unit of value paid, then again from the balances it leaves, until nothing
 * returns or the partial cap is reached. A fill is sized to the largest payment the
 * balances cover; the contract rounds each take down, so now and then a smaller payment
 * gains where that one nets zero, by less than one shannon or one iCKB base unit, and the
 * order is skipped that turn (sdk/node/docs/matching.md#sizing-and-rounding). A fill
 * returns its exchange value net of ten fees, the buffer for the
 * rebalancing it commits the bot to, so dust never ranks above zero. Nothing is taken
 * that the balances cannot pay: buyers and sellers fund each other only across steps,
 * whole orders beyond the balances wait for a later turn, and losing orders are never
 * bridges. The mining fee is paid by the reserve the balances exclude, so a bot with no
 * CKB to spare still serves buyers. Orders are shuffled once by the seed so equal fills
 * fall in no fixed order.
 */
export function matchTurn({
  orders,
  ckb,
  udt,
  exchangeRatio,
  feeRate,
  seed,
}: {
  orders: OrderGroup[];
  ckb: bigint;
  udt: bigint;
  exchangeRatio: ExchangeRatio;
  feeRate: ccc.Num;
  seed: number;
}): TurnMatch {
  const fee = partialOrderFee(orders, feeRate);
  const cost = fillCost(fee, exchangeRatio);
  const matchers = shuffled(
    orders.flatMap((group) =>
      [true, false].flatMap(
        (isCkb2Udt) => OrderMatcher.from(group, isCkb2Udt, fee) ?? [],
      ),
    ),
    seededKeys(seed),
  );
  const match: TurnMatch = {
    ckbDelta: 0n,
    udtDelta: 0n,
    partials: [],
    candidates: matchers.length,
    gains: matchers.filter((matcher) => returnsCost(matcher, cost, exchangeRatio)).length,
    fee,
    seed,
  };
  const balances = { ckb, udt };
  while (match.partials.length < MAX_MATCH_PARTIALS) {
    const best = bestFill(matchers, balances, cost, exchangeRatio);
    if (best === undefined) {
      break;
    }
    matchers.splice(best.index, 1);
    balances.ckb += best.fill.ckbDelta;
    balances.udt += best.fill.udtDelta;
    match.ckbDelta += best.fill.ckbDelta;
    match.udtDelta += best.fill.udtDelta;
    match.partials.push(...best.fill.partials);
  }
  return match;
}

/** The fill that returns most per unit of value paid from the balances, if one returns its cost. */
function bestFill(
  matchers: OrderMatcher[],
  balances: { ckb: bigint; udt: bigint },
  cost: bigint,
  { ckbScale, udtScale }: ExchangeRatio,
): { index: number; fill: Match } | undefined {
  let best: { index: number; fill: Match; net: bigint; paid: bigint } | undefined;
  for (const [index, matcher] of matchers.entries()) {
    const allowance = matcher.isCkb2Udt ? balances.udt : balances.ckb;
    // A completion is any size, but a partial leaves at least the order's own minimum
    // match, so the scrap a short balance would leave stays fillable by a later turn
    // instead of sitting on the book forever.
    const payment =
      allowance >= matcher.bMaxMatch
        ? matcher.bMaxMatch
        : ccc.numMin(allowance, matcher.bMaxMatch - matcher.bMinMatch);
    // A payment under the minimum matches nothing, whose net is never positive.
    const fill = matcher.match(payment);
    const net = netOf(fill, cost, { ckbScale, udtScale });
    const paid = matcher.isCkb2Udt
      ? -fill.udtDelta * udtScale
      : -fill.ckbDelta * ckbScale;
    if (net > 0n && (best === undefined || net * best.paid > best.net * paid)) {
      best = { index, fill, net, paid };
    }
  }
  return best;
}

/** The low bits of the read block's hash: a seed that changes every block, logged with the turn. */
export function seedOf(blockHash: ccc.Hex): number {
  return Number(BigInt(blockHash) & 0xff_ff_ff_ffn);
}

/**
 * Uniform 32-bit integers from a 32-bit seed (mulberry32), so a turn is replayable. They
 * only order the shuffle, so mulberry32's last step, a division into [0, 1) that keeps
 * the order, is left out.
 */
function seededKeys(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
