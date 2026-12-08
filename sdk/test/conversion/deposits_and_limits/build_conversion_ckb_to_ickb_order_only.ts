import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { completeTransaction } from "../../../src/complete.ts";
import { ORDER } from "../../../src/constants.ts";
import { ICKB_DEPOSIT_CAP } from "../../../src/udt.ts";
import { fillableBuyer } from "../../estimate/support/estimate_support.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";
import { mintedOrders, stubSigner } from "./support/sdk_fixture_support.ts";

// The built transaction as is: these tests read what the builders put in.
vi.mock(import("../../../src/complete.ts"), async (importOriginal) =>
  (await import("./support/passthrough_completion.ts")).passthroughCompletion(
    await importOriginal(),
  ),
);

afterEach(() => {
  vi.restoreAllMocks();
  // Back to the passthrough the factory gave it.
  vi.mocked(completeTransaction).mockReset();
});

const CKB_TO_ICKB = "ckb-to-ickb";

describe("buildConversionTransaction", () => {
  it("builds a CKB-to-iCKB conversion of several deposit caps as one order", async () => {
    const lock = script("11");
    const amount = ICKB_DEPOSIT_CAP * 2n + ccc.fixedPointFrom(10000);

    const result = await buildConversionTransaction(
      stubSigner,
      state({ ckbAvailable: amount, ickbAvailable: 0n }),
      CKB_TO_ICKB,
      amount,
    );

    expect(result).toMatchObject({ ok: true, conversionKind: "order" });
    if (!result.ok || result.conversionKind === "collect-only") {
      throw new Error("Expected a conversion");
    }
    // The order and its master alone: no deposit, no receipt.
    expect(result.tx.outputs.map(({ lock: outputLock }) => outputLock)).toEqual([
      ORDER,
      lock,
    ]);
    expect(mintedOrders(result.tx)).toMatchObject([{ ckbValue: amount, udtValue: 0n }]);
    // The order's occupied part and the master are the cell space collecting returns.
    const [order, master] = [...result.tx.outputCells];
    expect(result.cellSpace).toBe(
      ccc.fixedPointFrom(order?.occupiedSize ?? 0) + (master?.cellOutput.capacity ?? 0n),
    );
  });

  it("refuses a buy past what the next buy takes, and builds the most", async () => {
    const buyLimitCkb = ccc.fixedPointFrom(10_000_000);
    const read = state({ ckbAvailable: 2n * buyLimitCkb, buyLimitCkb });
    // An own buy the bot still fills takes its unfilled CKB off the limit.
    const own = fillableBuyer();

    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ckbAvailable: 2n * buyLimitCkb, buyLimitCkb, pendingOrders: [own] }),
        CKB_TO_ICKB,
        buyLimitCkb - own.order.ckbUnoccupied + 1n,
      ),
    ).resolves.toEqual({ ok: false, reason: "exceeds-buy-limit" });
    await expect(
      buildConversionTransaction(stubSigner, read, CKB_TO_ICKB, buyLimitCkb + 1n),
    ).resolves.toEqual({ ok: false, reason: "exceeds-buy-limit" });
    await expect(
      buildConversionTransaction(stubSigner, read, CKB_TO_ICKB, buyLimitCkb),
    ).resolves.toMatchObject({ ok: true });
    // A sale has no such limit.
    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ickbAvailable: 2n * buyLimitCkb, buyLimitCkb }),
        "ickb-to-ckb",
        buyLimitCkb + 1n,
      ),
    ).resolves.toMatchObject({ ok: true });
  });

  it("throws when the walk ends on the DAO output limit, which its last plans never reach", async () => {
    vi.mocked(completeTransaction).mockResolvedValue({
      ok: false,
      reason: "dao-output-limit",
    });

    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ckbAvailable: ICKB_DEPOSIT_CAP * 2n }),
        CKB_TO_ICKB,
        ICKB_DEPOSIT_CAP * 2n,
      ),
    ).rejects.toThrow(new Error("The last plan exceeds the DAO output limit"));
  });
});
