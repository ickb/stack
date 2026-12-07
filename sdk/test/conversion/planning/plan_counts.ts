import { describe, expect, it } from "vitest";
import { ckbToIckbConversionPlans } from "../../../src/conversion/plans.ts";
import { DAO_OUTPUT_LIMIT } from "../../../src/dao.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { ICKB_DEPOSIT_CAP } from "../../../src/udt.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";

// The planner starts at the most deposits the deployed DAO output limit holds beside the
// receipt, the order, its master and the change, and completion steps the count down; no
// policy cap sits below that.
describe("deposit plan counts", () => {
  it.each([
    // An exact multiple would leave no order, so the walk starts a deposit lower.
    { caps: 60n, first: 59 },
    { caps: 100n, first: DAO_OUTPUT_LIMIT - 4 },
  ])("starts the walk at $first deposits for $caps caps", ({ caps, first }) => {
    const amount = ICKB_DEPOSIT_CAP * caps;
    const plans = ckbToIckbConversionPlans(
      state({
        ckbAvailable: amount,
        ickbAvailable: 0n,
      }),
      amount,
    );

    expect(plans[0]?.depositCount).toBe(first);
    expect(plans.at(-1)?.depositCount).toBe(0);
  });
});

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
