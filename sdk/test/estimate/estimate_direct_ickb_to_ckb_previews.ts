import { describe, expect, it } from "vitest";
import { estimateIckbToCkbOrder } from "../../src/conversion/estimate.ts";
import { state } from "../transaction/base/support/sdk_core_support.ts";
import { ESTIMATE_SUITE, quote } from "./support/estimate_support.ts";

describe(ESTIMATE_SUITE, () => {
  it("prices an order whose default fee clears the threshold at that fee, not the dust one", () => {
    const amounts = { ckbValue: 0n, udtValue: 10n ** 12n };
    const system = state();
    const base = quote(false, amounts, system);

    expect(estimateIckbToCkbOrder(amounts, system, [])).toMatchObject({
      ckbFee: base.ckbFee,
      info: base.info,
    });
  });
});
