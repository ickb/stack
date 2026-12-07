import { describe, expect, it } from "vitest";
import { ckbToIckbConversionPlans } from "../../../src/conversion/plans.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";

describe("order plans at the fee threshold", () => {
  it("plans a CKB-to-iCKB order whose default fee is exactly the threshold, not one under it", () => {
    // At one to one the default fee on 100,000 shannons is 10, the threshold at rate one.
    const sampled = state({ exchangeRatio: Ratio.from({ ckbScale: 1n, udtScale: 1n }) });
    const [plan] = ckbToIckbConversionPlans(sampled, 100_000n);

    expect(plan?.order.estimate.ckbFee).toBe(10n);
    expect(plan?.order.estimate.info.isCkb2Udt()).toBe(true);
    expect(ckbToIckbConversionPlans(sampled, 99_999n)).toEqual([]);
  });
});
