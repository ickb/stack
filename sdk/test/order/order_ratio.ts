import { describe, expect, it } from "vitest";
import { quoteOrder } from "../../src/order/conversion.ts";
import { Ratio } from "../../src/order/ratio.ts";

const FEE_TOO_BIG = "Fee too big relative to feeBase";

describe("Ratio", () => {
  it("rejects a fee-bearing quote on an empty ratio", () => {
    expect(() =>
      quoteOrder(Ratio.empty(), true, 1n, { fee: 1n, feeBase: 100000n }),
    ).toThrow("Invalid ExchangeRatio");
  });

  it("rejects invalid fee policy before conversion", () => {
    const ratio = Ratio.from({ ckbScale: 1n, udtScale: 1n });
    const amounts = { ckbValue: 1n, udtValue: 0n };

    expect(() =>
      quoteOrder(ratio, true, amounts.ckbValue, { fee: 1n, feeBase: 1n }),
    ).toThrow(FEE_TOO_BIG);
    expect(() =>
      quoteOrder(ratio, true, amounts.ckbValue, { fee: 2n, feeBase: 1n }),
    ).toThrow(FEE_TOO_BIG);
    expect(() =>
      quoteOrder(ratio, true, amounts.ckbValue, { fee: 0n, feeBase: 0n }),
    ).toThrow("Fee base must be positive");
    expect(() =>
      quoteOrder(ratio, true, amounts.ckbValue, { fee: -1n, feeBase: 1n }),
    ).toThrow("Fee cannot be negative");
  });
});
