import type { ccc } from "@ckb-ccc/core";
import type { DepositCell } from "../logic.ts";
import {
  DEFAULT_ORDER_FEE,
  DEFAULT_ORDER_FEE_BASE,
  quoteOrder,
} from "../order/conversion.ts";
import type { Info } from "../order/info.ts";
import { ceilDiv, type ValueComponents } from "../utils/utils.ts";
import { maturity } from "./maturity.ts";
import type { SystemState } from "./types.ts";

/**
 * Quote details for one order-based conversion path.
 */
export interface ConversionOrderEstimate {
  /** CKB fee component embedded in the order conversion. */
  ckbFee: ccc.FixedPoint;
  /** Order info that should be encoded into a created order. */
  info: Info;
  /** Estimated maturity timestamp, in unix milliseconds. */
  maturity: ccc.Num;
}

/**
 * The CKB fee an order must pay for the conversion to place it: below it, the order is too
 * small to be worth the bot's fill. This conservative proxy stays separate from
 * partialOrderFee: the quote has no built order whose serialized size could supply that
 * fee yet.
 */
export function orderFeeThreshold(system: Pick<SystemState, "feeRate">): bigint {
  return 10n * system.feeRate;
}

/** Dates an order quote whose fee clears {@link orderFeeThreshold}. */
export function datedEstimate(
  { ckbFee, info }: { ckbFee: ccc.FixedPoint; info: Info },
  amounts: ValueComponents,
  system: SystemState,
  takenDeposits?: readonly DepositCell[],
): ConversionOrderEstimate {
  return { ckbFee, info, maturity: maturity({ info, amounts }, system, takenDeposits) };
}

/**
 * The smallest request one direction accepts as an order at the current fee rate. A
 * CKB-to-iCKB remainder pays the default order fee, which must cover the order fee threshold
 * of ten mining fees; an iCKB-to-CKB remainder can give its whole CKB value as the dust
 * fee, so its value must exceed the threshold. The extra unit covers the quote's rounding,
 * as the dust search's boundary shows; callers round up further for display.
 */
export function minimumOrderAmount(isCkb2Udt: boolean, system: SystemState): bigint {
  const threshold = orderFeeThreshold(system) + 1n;
  if (isCkb2Udt) {
    return ceilDiv(threshold * DEFAULT_ORDER_FEE_BASE, DEFAULT_ORDER_FEE);
  }
  const { ckbScale, udtScale } = system.exchangeRatio;
  return ceilDiv(threshold * ckbScale, udtScale);
}

/**
 * The order leg of an iCKB-to-CKB conversion: at the default fee when that fee clears the
 * threshold, else the smallest fee that does (a dust order). Either way it is dated: a
 * sell order at par is always covered by the pool (see `maturity`).
 */
export function estimateIckbToCkbOrder(
  amounts: ValueComponents,
  system: SystemState,
  takenDeposits: readonly DepositCell[],
): ConversionOrderEstimate | undefined {
  const targetFee = orderFeeThreshold(system);
  const base = quoteOrder(system.exchangeRatio, false, amounts.udtValue);
  const quote =
    // A default fee of exactly the target is also the dust search's answer: the lowest fee
    // reaching it converts the same amount, so the same info.
    // Stryker disable next-line EqualityOperator: see above.
    base.ok && base.ckbFee >= targetFee
      ? base
      : dustQuote(amounts.udtValue, system, targetFee);
  return quote === undefined
    ? undefined
    : datedEstimate(quote, amounts, system, takenDeposits);
}

/** The quote at the lowest fee that reaches `targetFee`, searched over the whole output. */
function dustQuote(
  amount: ccc.FixedPoint,
  system: SystemState,
  targetFee: bigint,
): { ckbFee: ccc.FixedPoint; info: Info } | undefined {
  const free = quoteOrder(system.exchangeRatio, false, amount, { fee: 0n });
  if (!free.ok) {
    return undefined;
  }
  // A quote's converted amount is positive, so the fee base is at least two.
  const feeBase = free.convertedAmount + 1n;
  const quoteAt = (fee: bigint): ReturnType<typeof quoteOrder> =>
    quoteOrder(system.exchangeRatio, false, amount, { fee, feeBase });
  let best = quoteAt(feeBase - 1n);
  if (!best.ok || best.ckbFee < targetFee) {
    return undefined;
  }

  // `best` is always the quote at `high`.
  let low = 0n;
  let high = feeBase - 1n;
  while (low < high) {
    const mid = (low + high) / 2n;
    const quote = quoteAt(mid);
    if (!quote.ok) {
      return undefined;
    }
    if (quote.ckbFee >= targetFee) {
      high = mid;
      best = quote;
    } else {
      low = mid + 1n;
    }
  }
  return best;
}
