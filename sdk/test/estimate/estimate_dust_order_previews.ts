import { describe, expect, it } from "vitest";
import { estimateIckbToCkbOrder } from "../../src/conversion/estimate.ts";
import { headerLike, state } from "../transaction/base/support/sdk_core_support.ts";
import { ESTIMATE_SUITE } from "./support/estimate_support.ts";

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
