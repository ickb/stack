import { afterEach, describe, expect, it, vi } from "vitest";
import { estimateIckbToCkbOrder } from "../../src/conversion/estimate.ts";
import { Ratio } from "../../src/order/ratio.ts";
import { headerLike, state } from "../transaction/base/support/sdk_core_support.ts";
import { ESTIMATE_SUITE } from "./support/estimate_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe(ESTIMATE_SUITE, () => {
  it("returns no iCKB-to-CKB estimate when both default and dust estimates are missing", () => {
    const result = estimateIckbToCkbOrder({ ckbValue: 0n, udtValue: 0n }, state(), []);

    expect(result).toBeUndefined();
  });
});

describe(`${ESTIMATE_SUITE} dust fallback`, () => {
  it("uses a dust quote when the default quote has no actionable maturity", () => {
    const result = estimateIckbToCkbOrder(
      { ckbValue: 0n, udtValue: 100000n },
      state({
        // The default fee pays 10 here; a threshold of 20 sends the estimate to the dust search.
        feeRate: 2n,
        tip: headerLike(0n, { timestamp: 1234n }),
      }),
      [],
    );

    expect(result).toMatchObject({
      maturity: 601234n,
    });
    // The default fee pays 10; only the dust search reaches the threshold of 20.
    expect(result?.ckbFee).toBe(20n);
  });
});

describe(`${ESTIMATE_SUITE} dust order validity`, () => {
  it("builds dust iCKB-to-CKB orders with quote-preserving Uint64 encoding", () => {
    const maxUint64 = (1n << 64n) - 1n;
    const exchangeRatio = Ratio.from({
      ckbScale: 10000000000000000n,
      udtScale: 11850413696044750n,
    });
    const result = estimateIckbToCkbOrder(
      { ckbValue: 0n, udtValue: 1000000n },
      state({
        exchangeRatio,
        feeRate: 33222n,
        tip: headerLike(0n, { timestamp: 1234n }),
      }),
      [],
    );

    if (result === undefined) {
      throw new Error("Expected dust iCKB-to-CKB order estimate");
    }
    expect(result.maturity).toBe(601234n);
    expect(result.ckbFee).toBeGreaterThanOrEqual(332220n);
    expect(result.info.udtToCkb.ckbScale).toBeLessThanOrEqual(maxUint64);
    expect(result.info.udtToCkb.udtScale).toBeLessThanOrEqual(maxUint64);
  });
});
