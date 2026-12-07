import { ccc } from "@ckb-ccc/ccc";
import type { ickb } from "@ickb/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTransactionPreview } from "../../src/action/transaction.ts";
import {
  buildConversionTransactionMock,
  collectionPlan,
  failedPlan,
  state,
  successfulPlan,
  txWithInput,
  walletConfigWith,
} from "./fixtures/transaction.ts";

// Each test scripts the SDK's build through the fixture's `walletConfigWith`.
vi.mock(import("@ickb/sdk"), async (importOriginal) => {
  const { ickb: actual } = await importOriginal();
  return {
    ickb: {
      ...actual,
      buildConversionTransaction: vi.fn(),
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildTransactionPreview", () => {
  it("delegates planning and completion to the SDK and reports the planned fee", async () => {
    const tx = txWithInput("99");
    const buildConversionTransaction = buildConversionTransactionMock(
      successfulPlan({
        tx,
        networkFee: 42n,
        readyAt: new Date(123),
        cellSpace: 9n,
      }),
    );
    const txState = state();
    const config = walletConfigWith({ buildConversionTransaction });

    const txInfo = await buildTransactionPreview(txState, true, 7n, config);

    expect(buildConversionTransaction).toHaveBeenCalledTimes(1);
    expect(buildConversionTransaction).toHaveBeenCalledWith(
      config.signer,
      txState,
      "ckb-to-ickb",
      7n,
    );
    expect(txInfo).toMatchObject({
      ok: true,
      tx,
      networkFee: 42n,
      readyAt: new Date(123),
      cellSpace: 9n,
    });
  });

  it.each<ickb.ConversionKind>(["collect-only", "order", "direct-plus-order"])(
    "preserves SDK conversion intent %s",
    async (kind) => {
      const config = walletConfigWith({
        buildConversionTransaction: buildConversionTransactionMock(
          kind === "collect-only"
            ? collectionPlan()
            : successfulPlan({ conversionKind: kind }),
        ),
      });

      await expect(
        buildTransactionPreview(state({ ckbNative: 1n }), true, 1n, config),
      ).resolves.toMatchObject({
        conversionKind: kind,
      });
    },
  );
});

describe("buildTransactionPreview failure messages", () => {
  it("maps SDK planner failures to interface copy", async () => {
    const cases: Array<[Parameters<typeof failedPlan>[0], string]> = [
      ["insufficient-ckb", "More CKB than you have"],
      ["insufficient-ickb", "More iCKB than you have"],
      ["exceeds-one-transaction", "More than one transaction can convert"],
      ["nothing-to-collect", "Nothing to collect yet"],
      ["inputs-pending", "Another transaction is confirming"],
    ];

    for (const [reason, message] of cases) {
      const config = walletConfigWith({
        buildConversionTransaction: buildConversionTransactionMock(failedPlan(reason)),
      });

      await expect(
        buildTransactionPreview(
          state({ ckbNative: 1n, ckbConvertible: 1n }),
          true,
          1n,
          config,
        ),
      ).resolves.toEqual({ ok: false, error: message, reason });
    }
  });

  it("names the SDK's bound, rounded so it still holds", async () => {
    const atLeast = (minimum: bigint): ickb.ConversionTransactionResult => ({
      ok: false,
      reason: "amount-too-small",
      minimum,
    });
    for (const [isCkb2Udt, failure, message] of [
      [true, atLeast(33_222_000_000n), "Enter at least 340 CKB"],
      [true, atLeast(1_040_000_000n), "Enter at least 11 CKB"],
      [false, atLeast(95n), "Enter at least 0.00000095 iCKB"],
      [false, atLeast(5n), "Enter at least 0.00000005 iCKB"],
      // A minimum already round stays as it is.
      [true, atLeast(1_200_000_000n), "Enter at least 12 CKB"],
    ] as const) {
      const config = walletConfigWith({
        buildConversionTransaction: buildConversionTransactionMock(failure),
      });

      await expect(
        buildTransactionPreview(state({ ckbNative: 1n }), isCkb2Udt, 1n, config),
      ).resolves.toMatchObject({ error: message });
    }
    // A buy's bound is Max, rounded down instead.
    for (const [ckbConvertible, message] of [
      [1_016_304_012_345_678n, "Enter at most 10000000 CKB"],
      [1_299_999_999n, "Enter at most 12 CKB"],
      // The wallet's own buys still filling take the whole limit.
      [0n, "Wait for a bot to fill your converting CKB"],
    ] as const) {
      const config = walletConfigWith({
        buildConversionTransaction: buildConversionTransactionMock({
          ok: false,
          reason: "exceeds-buy-limit",
        }),
      });

      await expect(
        buildTransactionPreview(state({ ckbConvertible }), true, 1n, config),
      ).resolves.toMatchObject({ error: message });
    }
  });
});

describe("buildTransactionPreview capacity failures", () => {
  it("names what ran out when completion falls short past the planner's checks", async () => {
    const config = walletConfigWith({
      buildConversionTransaction: buildConversionTransactionMock({
        ok: false,
        reason: "insufficient-capacity",
        cause: new ccc.ErrorTransactionInsufficientCapacity(61n),
      }),
    });

    await expect(
      buildTransactionPreview(
        state({ ckbNative: 1n, ckbConvertible: 1n }),
        true,
        1n,
        config,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Not enough spare CKB for the cells and the network fee",
      reason: "insufficient-capacity",
    });
  });
});
