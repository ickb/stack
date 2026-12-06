import { ccc } from "@ckb-ccc/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { ICKB_DEPOSIT_CAP } from "../../../src/udt.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";
import {
  outPointsOf,
  spentOutPoints,
  stubSigner,
} from "../deposits_and_limits/support/sdk_fixture_support.ts";
import { projectionReadyDeposit } from "./support/sdk_cell_support.ts";

// The built transaction as is: these tests read what the builders put in.
vi.mock(import("../../../src/complete.ts"), async (importOriginal) =>
  (
    await import("../deposits_and_limits/support/passthrough_completion.ts")
  ).passthroughCompletion(await importOriginal()),
);

afterEach(() => {
  vi.restoreAllMocks();
});

const ICKB_TO_CKB = "ickb-to-ckb";

describe("buildConversionTransaction", () => {
  it("skips iCKB-to-CKB deposits above the requested amount even with high surplus", async () => {
    const amount = ICKB_DEPOSIT_CAP + ICKB_DEPOSIT_CAP / 2n;
    const oversized = projectionReadyDeposit(amount + 1n, 0n, {
      ckbValue: ICKB_DEPOSIT_CAP * 2n,
      id: "c1",
    });
    const fitting = projectionReadyDeposit(ICKB_DEPOSIT_CAP, 15n * 60n * 1000n, {
      ckbValue: ICKB_DEPOSIT_CAP,
      id: "c2",
    });

    const result = await buildConversionTransaction(
      stubSigner,
      state({
        exchangeRatio: Ratio.from({ ckbScale: 1n, udtScale: 1n }),
        poolDeposits: [oversized, fitting],
        ckbAvailable: 0n,
        ickbAvailable: amount,
      }),
      ICKB_TO_CKB,
      amount,
    );

    expect(result).toMatchObject({ ok: true, conversionKind: "direct-plus-order" });
    if (!result.ok || result.conversionKind === "collect-only") {
      throw new Error("Expected a conversion");
    }
    expect(spentOutPoints(result.tx)).toEqual(outPointsOf([fitting]));
    // The withdrawal request is the amount's; its owner cell, the order's occupied part and
    // the master are the cell space collecting returns.
    const [, owner, order, master] = [...result.tx.outputCells];
    expect(result.cellSpace).toBe(
      (owner?.cellOutput.capacity ?? 0n) +
        ccc.fixedPointFrom(order?.occupiedSize ?? 0) +
        (master?.cellOutput.capacity ?? 0n),
    );
    expect(owner?.cellOutput.capacity).toBeGreaterThan(0n);
  });

  it("converts an amount the deposits cover exactly with one deposit fewer and an order", async () => {
    const fitting = projectionReadyDeposit(ICKB_DEPOSIT_CAP, 15n * 60n * 1000n, {
      ckbValue: ICKB_DEPOSIT_CAP,
      id: "c2",
    });

    const result = await buildConversionTransaction(
      stubSigner,
      state({
        exchangeRatio: Ratio.from({ ckbScale: 1n, udtScale: 1n }),
        poolDeposits: [fitting],
        ckbAvailable: 0n,
        ickbAvailable: ICKB_DEPOSIT_CAP,
      }),
      ICKB_TO_CKB,
      ICKB_DEPOSIT_CAP,
    );

    // The only shorter prefix is none: the whole amount goes to the order.
    expect(result).toMatchObject({ ok: true, conversionKind: "order" });
    if (!result.ok || result.conversionKind === "collect-only") {
      throw new Error("Expected a conversion");
    }
    expect(spentOutPoints(result.tx)).toEqual([]);
    expect(result.cellSpace).toBeGreaterThan(0n);
  });
});
