import type { SystemState } from "../../../src/conversion/types.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { quoteOrder } from "../../../src/order/conversion.ts";
import { Info } from "../../../src/order/info.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { projectionOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";

export const ESTIMATE_SUITE = "estimate";

/** Half the DAO price, in CKB per iCKB, as an order ratio. */
export const HALF_PRICE = { ckbScale: 2n, udtScale: 1n };
/** Twice the DAO price, in CKB per iCKB, as an order ratio. */
export const DOUBLE_PRICE = { ckbScale: 1n, udtScale: 2n };

/**
 * A seller the bot would take whole (a cap's worth at half the DAO price, any minimum
 * match), committed at `blockNumber`; undefined means uncommitted, so fresh.
 */
export function sittingSeller(
  blockNumber: bigint | undefined,
  price: { ckbScale: bigint; udtScale: bigint } = HALF_PRICE,
  udtValue = 10n ** 13n,
): OrderGroup {
  return projectionOrderGroup({
    ckbValue: 0n,
    udtValue,
    isDualRatio: false,
    isMatchable: true,
    blockNumber,
    info: Info.from({
      ckbToUdt: Ratio.empty(),
      udtToCkb: Ratio.from(price),
      ckbMinMatchLog: 0,
    }),
  });
}

/** A buyer the bot would take whole: a cap's worth of CKB at twice the DAO price. */
export function fillableBuyer(
  ckbValue = 10n ** 13n,
  price: { ckbScale: bigint; udtScale: bigint } = DOUBLE_PRICE,
): OrderGroup {
  return projectionOrderGroup({
    ckbValue,
    udtValue: 0n,
    isDualRatio: false,
    isMatchable: true,
    info: Info.from({
      ckbToUdt: Ratio.from(price),
      udtToCkb: Ratio.empty(),
      ckbMinMatchLog: 0,
    }),
  });
}

/** The quote, at the default fee unless given, as the planners take it; throws when no order ratio represents it. */
export function quote(
  isCkb2Udt: boolean,
  amounts: { ckbValue: bigint; udtValue: bigint },
  state: SystemState,
  options: { fee?: bigint; feeBase?: bigint } = {},
): Extract<ReturnType<typeof quoteOrder>, { ok: true }> {
  const result = quoteOrder(
    state.exchangeRatio,
    isCkb2Udt,
    isCkb2Udt ? amounts.ckbValue : amounts.udtValue,
    options,
  );
  if (!result.ok) {
    throw new Error("Expected an order ratio to represent the quote");
  }
  return result;
}
