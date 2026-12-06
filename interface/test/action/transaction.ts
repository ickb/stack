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

  it("delegates the iCKB-to-CKB direction", async () => {
    const buildConversionTransaction = buildConversionTransactionMock();
    const config = walletConfigWith({ buildConversionTransaction });

    await buildTransactionPreview(state({ ickbNative: 5n }), false, 5n, config);

    expect(buildConversionTransaction).toHaveBeenCalledWith(
      config.signer,
      expect.anything(),
      "ickb-to-ckb",
      5n,
    );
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
    const cases: Array<["insufficient-ckb" | "insufficient-ickb", string]> = [
      ["insufficient-ckb", "More CKB than you have"],
      ["insufficient-ickb", "More iCKB than you have"],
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
      ).resolves.toEqual({ ok: false, error: message });
    }
  });

  it("names the SDK's minimum, rounded up", async () => {
    for (const [isCkb2Udt, minimum, message] of [
      [true, 33_222_000_000n, "Enter at least 340 CKB"],
      [true, 1_040_000_000n, "Enter at least 11 CKB"],
      [false, 95n, "Enter at least 0.00000095 iCKB"],
      [false, 5n, "Enter at least 0.00000005 iCKB"],
      // A minimum already round stays as it is.
      [true, 1_200_000_000n, "Enter at least 12 CKB"],
    ] as const) {
      const config = walletConfigWith({
        buildConversionTransaction: buildConversionTransactionMock({
          ok: false,
          reason: "amount-too-small",
          minimum,
        }),
      });

      await expect(
        buildTransactionPreview(state({ ckbNative: 1n }), isCkb2Udt, 1n, config),
      ).resolves.toMatchObject({ error: message });
    }
  });

  it("says nothing to do at amount zero with nothing to collect, without the SDK", async () => {
    // The SDK throws for that request: the screen asks hasCollectable first.
    const buildConversionTransaction = buildConversionTransactionMock();
    const config = walletConfigWith({ buildConversionTransaction });

    await expect(
      buildTransactionPreview(state({ ckbNative: 1n }), true, 0n, config),
    ).resolves.toEqual({ ok: false, error: "Nothing to collect yet" });
    expect(buildConversionTransaction).not.toHaveBeenCalled();
  });

  it("asks the SDK for a collection when there is something to collect", async () => {
    const buildConversionTransaction = buildConversionTransactionMock(collectionPlan());
    const config = walletConfigWith({ buildConversionTransaction });

    await expect(
      buildTransactionPreview(state({ hasCollectable: true }), true, 0n, config),
    ).resolves.toMatchObject({ ok: true, conversionKind: "collect-only" });
    expect(buildConversionTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("buildTransactionPreview result", () => {
  it("previews the SDK's result itself, with what it keeps for the send, frozen", async () => {
    const plan = successfulPlan();
    const buildConversionTransaction = buildConversionTransactionMock(plan);
    const config = walletConfigWith({ buildConversionTransaction });

    const txInfo = await buildTransactionPreview(state(), false, 1n, config);

    expect(txInfo).toBe(plan);
    expect(Object.isFrozen(txInfo)).toBe(true);
  });
});

describe("buildTransactionPreview completion", () => {
  it("does not complete locally: the SDK returns the funded transaction", async () => {
    const completeFeeBy = vi
      .spyOn(ccc.Transaction.prototype, "completeFeeBy")
      .mockResolvedValue([0, false]);

    const config = walletConfigWith({});
    await buildTransactionPreview(state({ ckbNative: 1n }), true, 1n, config);

    expect(completeFeeBy).not.toHaveBeenCalled();
  });
});

describe("buildTransactionPreview thrown failures", () => {
  it("logs a thrown SDK failure and shows a fixed TxInfo error", async () => {
    const failure = new Error("planner failed");
    const plannerFailure = walletConfigWith({
      buildConversionTransaction: vi
        .fn<typeof ickb.buildConversionTransaction>()
        .mockRejectedValue(failure),
    });
    const log = vi.spyOn(console, "error").mockReturnValue();
    await expect(
      buildTransactionPreview(state({ ckbNative: 1n }), true, 1n, plannerFailure),
    ).resolves.toMatchObject({ error: "Preview unavailable" });
    expect(log).toHaveBeenCalledExactlyOnceWith(failure);
    log.mockRestore();
  });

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
    });
  });

  it("names an iCKB amount past Max but within the balance as too big for one transaction", async () => {
    const config = walletConfigWith({
      buildConversionTransaction: buildConversionTransactionMock(
        failedPlan("insufficient-ickb"),
      ),
    });
    // Ten iCKB held, four in the wallet and six to collect.
    const held = state({ ickbNative: 4n, ickbCollectable: 6n, ickbConvertible: 5n });

    for (const amount of [6n, 10n]) {
      await expect(buildTransactionPreview(held, false, amount, config)).resolves.toEqual(
        {
          ok: false,
          error: "More than one transaction can convert",
        },
      );
    }
    // At Max, or past the balance, the reason keeps its own message.
    await expect(buildTransactionPreview(held, false, 5n, config)).resolves.toEqual({
      ok: false,
      error: "More iCKB than you have",
    });
    await expect(buildTransactionPreview(held, false, 11n, config)).resolves.toEqual({
      ok: false,
      error: "More iCKB than you have",
    });
    // So does a pending input, which no amount changes.
    const pending = walletConfigWith({
      buildConversionTransaction: buildConversionTransactionMock({
        ok: false,
        reason: "inputs-pending",
      }),
    });
    await expect(buildTransactionPreview(held, false, 6n, pending)).resolves.toEqual({
      ok: false,
      error: "Another transaction is confirming",
    });
    // Too small stays too small, whatever Max is.
    const tooSmall = walletConfigWith({
      buildConversionTransaction: buildConversionTransactionMock({
        ok: false,
        reason: "amount-too-small",
        minimum: 7n,
      }),
    });
    await expect(buildTransactionPreview(held, false, 6n, tooSmall)).resolves.toEqual({
      ok: false,
      error: "Enter at least 0.00000007 iCKB",
    });
    // CKB past Max is the cells and the fee every transaction pays: its own message, even
    // where the same amount would be past iCKB Max too.
    const ckb = walletConfigWith({
      buildConversionTransaction: buildConversionTransactionMock({
        ok: false,
        reason: "insufficient-capacity",
        cause: new ccc.ErrorTransactionInsufficientCapacity(1n),
      }),
    });
    await expect(
      buildTransactionPreview(
        state({ ...held, ckbNative: 10n, ckbConvertible: 5n }),
        true,
        6n,
        ckb,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Not enough spare CKB for the cells and the network fee",
    });
  });
});
