import { ccc } from "@ckb-ccc/core";
import { script, StubClient } from "@ickb/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { completeTransaction } from "../../../src/complete.ts";
import { broadcastBeforeOf } from "../../../src/internal.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";
import {
  spentOutPoints,
  stubSigner,
} from "../deposits_and_limits/support/sdk_fixture_support.ts";
import { placeholderWithdrawal } from "../withdrawal_quotes/support/sdk_cell_support.ts";

// The built transaction as is: these tests read what the builders put in.
vi.mock(import("../../../src/complete.ts"), async (importOriginal) =>
  (
    await import("../deposits_and_limits/support/passthrough_completion.ts")
  ).passthroughCompletion(await importOriginal()),
);

afterEach(() => {
  vi.restoreAllMocks();
});

const CKB_TO_ICKB = "ckb-to-ickb";
const ICKB_TO_CKB = "ickb-to-ckb";

const AMOUNT_TOO_SMALL = "amount-too-small";
const FULL_WORKSPACE_TIMEOUT_MS = 20_000;
describe("buildConversionTransaction", () => {
  it("reads a spread copy of a state, and refuses one that lost the SDK's key", async () => {
    const read = state({ ckbAvailable: 1n });

    await expect(
      buildConversionTransaction(stubSigner, { ...read }, CKB_TO_ICKB, 2n),
    ).resolves.toEqual({ ok: false, reason: "insufficient-ckb" });
    // A structured clone keeps no symbol-keyed field, as a hand-made state has none.
    await expect(
      buildConversionTransaction(stubSigner, structuredClone(read), CKB_TO_ICKB, 2n),
    ).rejects.toThrow(new Error("state missing"));
  });

  it("refuses a negative amount and returns typed failures past the balance", async () => {
    await expect(
      buildConversionTransaction(stubSigner, state(), CKB_TO_ICKB, -1n),
    ).rejects.toThrow(new RangeError("Conversion amount is negative"));
    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ckbAvailable: 1n }),
        CKB_TO_ICKB,
        2n,
      ),
    ).resolves.toMatchObject({ ok: false, reason: "insufficient-ckb" });
    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ickbAvailable: 1n }),
        ICKB_TO_CKB,
        2n,
      ),
    ).resolves.toMatchObject({ ok: false, reason: "insufficient-ickb" });
    // Within the balance but past what one transaction is offered: iCKB only, since every
    // iCKB-to-CKB plan spends the whole amount in iCKB.
    const pastShare = state({
      ckbAvailable: 5n,
      ckbConvertible: 1n,
      ickbAvailable: 5n,
      ickbConvertible: 1n,
    });
    await expect(
      buildConversionTransaction(stubSigner, pastShare, ICKB_TO_CKB, 2n),
    ).resolves.toEqual({ ok: false, reason: "exceeds-one-transaction" });
    for (const [direction, amount] of [
      [ICKB_TO_CKB, 1n],
      [CKB_TO_ICKB, 2n],
    ] as const) {
      await expect(
        buildConversionTransaction(stubSigner, pastShare, direction, amount),
      ).resolves.not.toMatchObject({ reason: "exceeds-one-transaction" });
    }
  });

  it("refuses a direction that is neither of the two, at any amount", async () => {
    const sideways = new TypeError("Unknown conversion direction: sideways");

    for (const amount of [0n, 1n]) {
      await expect(
        buildConversionTransaction(
          stubSigner,
          state({ ckbAvailable: 1n, ickbAvailable: 1n }),
          // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- A plain-JS caller's typo, which TypeScript cannot see.
          JSON.parse('"sideways"'),
          amount,
        ),
      ).rejects.toThrow(sideways);
    }
  });

  it("returns typed failures for tiny orders", async () => {
    await expect(
      buildConversionTransaction(
        stubSigner,
        state({
          ckbAvailable: 1n,
          ickbAvailable: 0n,
        }),
        CKB_TO_ICKB,
        1n,
      ),
    ).resolves.toEqual({
      ok: false,
      reason: AMOUNT_TOO_SMALL,
      // Ten mining fees at fee rate 1, plus one, at the 0.01% order fee.
      minimum: 110_000n,
    });
    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ ickbAvailable: 1n }),
        ICKB_TO_CKB,
        1n,
      ),
    ).resolves.toEqual({
      ok: false,
      reason: AMOUNT_TOO_SMALL,
      // A sell can pay its whole value as fee: ten mining fees plus one, at par.
      minimum: 11n,
    });
  });

  it("returns collect-only success when the collection has activity", async () => {
    const collectable = state({
      readyWithdrawals: [placeholderWithdrawal],
      hasCollectable: true,
    });
    const result = await buildConversionTransaction(
      stubSigner,
      collectable,
      CKB_TO_ICKB,
      0n,
    );

    // Completed with the caller's signer and state, as every conversion is.
    expect(completeTransaction).toHaveBeenCalledWith(expect.anything(), {
      signer: stubSigner,
      state: collectable,
    });

    // A collection takes only what is ready and mints no order: it has no date, no
    // conversion fee and no cell space.
    expect(result).toMatchObject({ ok: true, conversionKind: "collect-only" });
    expect(Object.keys(result)).toEqual(["ok", "tx", "networkFee", "conversionKind"]);
    // A collection requests no withdrawal; the send still finds the key, or it would throw.
    expect(broadcastBeforeOf(result)).toBeUndefined();
    if (!result.ok) {
      throw new Error("Expected a collection");
    }
    // The collection spends the ready withdrawal request and its owner marker.
    expect(spentOutPoints(result.tx)).toEqual([
      placeholderWithdrawal.owned.cell.outPoint.toHex(),
      placeholderWithdrawal.owner.cell.outPoint.toHex(),
    ]);
  });

  it("returns inputs-pending when the signer's cache marks an input unusable", async () => {
    const cache = new ccc.ClientCacheMemory();
    const signer = new ccc.SignerCkbScriptReadonly(
      new StubClient({ cache }),
      script("11"),
    );
    const collectable = state({
      readyWithdrawals: [placeholderWithdrawal],
      hasCollectable: true,
    });
    // An input recorded but not marked is no pending spend.
    await cache.recordCells(placeholderWithdrawal.owned.cell);
    await expect(
      buildConversionTransaction(signer, collectable, CKB_TO_ICKB, 0n),
    ).resolves.toMatchObject({ ok: true });

    // The second of the two inputs, so every input is checked, not only the first.
    await cache.markUnusable(placeholderWithdrawal.owner.cell.outPoint);
    await expect(
      buildConversionTransaction(signer, collectable, CKB_TO_ICKB, 0n),
    ).resolves.toEqual({ ok: false, reason: "inputs-pending" });
  });

  it("returns a collection's shortfall as the build's value", async () => {
    const cause = new ccc.ErrorTransactionInsufficientCapacity(1n);
    vi.mocked(completeTransaction).mockResolvedValueOnce({
      ok: false,
      reason: "insufficient-capacity",
      cause,
    });

    await expect(
      buildConversionTransaction(
        stubSigner,
        state({ readyWithdrawals: [placeholderWithdrawal], hasCollectable: true }),
        CKB_TO_ICKB,
        0n,
      ),
    ).resolves.toEqual({ ok: false, reason: "insufficient-capacity", cause });
  });

  it("refuses amount zero without anything to collect", async () => {
    const cell = ccc.Cell.from({
      outPoint: { txHash: `0x${"78".repeat(32)}`, index: 0 },
      cellOutput: { capacity: ccc.fixedPointFrom(200), lock: script("11") },
      outputData: "0x",
    });

    // Liquid cells alone would only be compacted, which is not worth a fee.
    await expect(
      buildConversionTransaction(stubSigner, state({ cells: [cell] }), CKB_TO_ICKB, 0n),
    ).resolves.toEqual({ ok: false, reason: "nothing-to-collect" });
  });
});

describe("buildConversionTransaction order-only paths", () => {
  it(
    "builds an order-only iCKB-to-CKB conversion while collecting ready withdrawals",
    async () => {
      await expect(
        buildConversionTransaction(
          stubSigner,
          state({
            readyWithdrawals: [placeholderWithdrawal],
            ickbAvailable: ccc.fixedPointFrom(1),
          }),
          ICKB_TO_CKB,
          ccc.fixedPointFrom(1),
        ),
      ).resolves.toMatchObject({ ok: true, conversionKind: "order" });
    },
    FULL_WORKSPACE_TIMEOUT_MS,
  );
});
