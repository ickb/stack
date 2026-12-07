import { ccc } from "@ckb-ccc/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  estimateIckbToCkbOrder,
  orderFeeThreshold,
} from "../../src/conversion/estimate.ts";
import { Ratio } from "../../src/order/ratio.ts";
import { headerLike, state } from "../transaction/base/support/sdk_core_support.ts";
import { ESTIMATE_SUITE, quote } from "./support/estimate_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe(ESTIMATE_SUITE, () => {
  it("prices an order whose default fee is under the threshold at a dust fee", () => {
    const amounts = { ckbValue: 0n, udtValue: 100000n };
    // The default fee pays 10 here, under a threshold of 20.
    const system = state({ feeRate: 2n });
    const result = quote(false, amounts, system);

    expect(result.convertedAmount).toBe(99990n);
    expect(result.ckbFee).toBe(10n);
    expect(orderFeeThreshold(system)).toBe(20n);
    expect(estimateIckbToCkbOrder(amounts, system, [])?.ckbFee).toBeGreaterThanOrEqual(
      20n,
    );
  });

  it("uses the chain tip timestamp for preview maturity", () => {
    const amounts = { ckbValue: 0n, udtValue: 1000000n };
    const system = state({ tip: headerLike(0n, { timestamp: 1234n }) });

    expect(quote(false, amounts, system).convertedAmount).toBe(999900n);
    expect(estimateIckbToCkbOrder(amounts, system, [])).toMatchObject({
      ckbFee: 100n,
      maturity: 601234n,
    });
  });

  it("charges UDT-to-CKB fees in CKB units", () => {
    const system = state({ exchangeRatio: Ratio.from({ ckbScale: 2n, udtScale: 1n }) });
    const result = quote(false, { ckbValue: 0n, udtValue: 100n }, system, {
      fee: 1n,
      feeBase: 10n,
    });

    expect(result.convertedAmount).toBe(45n);
    // In iCKB the fee would be ten, the threshold itself.
    expect(result.ckbFee).toBe(5n);
    expect(orderFeeThreshold(system)).toBe(10n);
  });

  it("uses the fee-adjusted CKB output for UDT-to-CKB maturity", () => {
    const amounts = { ckbValue: 0n, udtValue: ccc.fixedPointFrom("100000.001") };
    const system = state({
      exchangeRatio: Ratio.from({
        ckbScale: 10000000000000000n,
        udtScale: 10008200000000000n,
      }),
    });

    expect(quote(false, amounts, system).convertedAmount).toBeLessThan(
      ccc.fixedPointFrom(100082),
    );
    expect(estimateIckbToCkbOrder(amounts, system, [])?.maturity).toBe(600000n);
  });
});
