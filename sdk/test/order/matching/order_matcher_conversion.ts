import { ccc } from "@ckb-ccc/core";
import { describe, expect, it } from "vitest";
import { quoteOrder } from "../../../src/order/conversion.ts";
import { Info } from "../../../src/order/info.ts";
import { OrderMatcher } from "../../../src/order/matcher.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import {
  fullMatchOutput,
  makeUdtToCkbOrder,
  resolvedOrderGroup,
} from "./support/order_match_helpers.ts";
import { makeOrderCell } from "./support/order_order_helpers.ts";

const ORDER_MATCHER_SUITE = "OrderMatcher";
const UNREPRESENTABLE = { ok: false, reason: "unrepresentable" };

/** The quote, which these cases expect an order ratio to represent. */
function quoted(
  result: ReturnType<typeof quoteOrder>,
): Extract<typeof result, { ok: true }> {
  if (!result.ok) {
    throw new Error("Expected a representable quote");
  }
  return result;
}

describe(ORDER_MATCHER_SUITE, () => {
  it("reports UDT-to-CKB fee in CKB units", () => {
    const result = quoted(
      quoteOrder(Ratio.from({ ckbScale: 2n, udtScale: 1n }), false, 100n, {
        fee: 1n,
        feeBase: 10n,
      }),
    );

    expect(result.convertedAmount).toBe(45n);
    expect(result.ckbFee).toBe(5n);
    expect(fullMatchOutput(false, result.info, { ckbValue: 0n, udtValue: 100n })).toBe(
      45n,
    );
  });

  it("reports no fee for a fee-free quote, whatever its rounding", () => {
    // One shannon buys a third of a UDT unit, quoted up to one.
    const result = quoted(
      quoteOrder(Ratio.from({ ckbScale: 1n, udtScale: 3n }), true, 1n, {
        fee: 0n,
        feeBase: 10n,
      }),
    );

    expect(result.convertedAmount).toBe(1n);
    expect(result.ckbFee).toBe(0n);
  });
});

describe(ORDER_MATCHER_SUITE, () => {
  it("finds a quote unrepresentable whose only preserving ratio has a term just past Uint64", () => {
    expect(
      quoteOrder(Ratio.from({ ckbScale: 1n << 64n, udtScale: 1n }), true, 1n, {
        fee: 0n,
        feeBase: 100000n,
      }),
    ).toEqual(UNREPRESENTABLE);
  });

  it("finds a quote unrepresentable whose bounded fraction would round the input below it", () => {
    // The quote is 2^65 - 1; the closest Uint64 fraction under it, (2^64 - 2) / (2^64 - 1),
    // rounds 2^65 up to only 2^65 - 2.
    expect(
      quoteOrder(
        Ratio.from({ ckbScale: (1n << 65n) - 1n, udtScale: 1n << 65n }),
        true,
        1n << 65n,
        { fee: 0n, feeBase: 100000n },
      ),
    ).toEqual(UNREPRESENTABLE);
  });
});

describe(ORDER_MATCHER_SUITE, () => {
  it("uses udtToCkb scales for UDT-to-CKB orders", () => {
    const order = makeUdtToCkbOrder();
    const group = resolvedOrderGroup(order);

    const matcher = OrderMatcher.from(group, false, 0n);

    if (matcher === undefined) {
      throw new Error("Expected UDT-to-CKB order to be matchable");
    }
    expect(OrderMatcher.from(group, true, 0n)).toBeUndefined();
    expect(matcher.aScale).toBe(2n);
    expect(matcher.bScale).toBe(5n);
    expect(matcher.bMaxMatch).toBeGreaterThan(0n);
  });

  it("rejects orders whose fee takes all their spendable input", () => {
    const order = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(1),
      udtValue: 0n,
      info: Info.from({
        ckbToUdt: { ckbScale: 1n, udtScale: 1n },
        udtToCkb: Ratio.empty(),
        ckbMinMatchLog: 0,
      }),
      master: {
        type: "absolute",
        value: {
          txHash: "0x3333333333333333333333333333333333333333333333333333333333333333",
          index: 1n,
        },
      },
      outPoint: {
        txHash: "0x4545454545454545454545454545454545454545454545454545454545454545",
        index: 0n,
      },
    });

    expect(
      OrderMatcher.from(resolvedOrderGroup(order), true, ccc.fixedPointFrom(1)),
    ).toBeUndefined();
  });
});
