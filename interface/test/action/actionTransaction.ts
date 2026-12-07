import type { ickb } from "@ickb/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { transact, type AttemptState } from "../../src/action/actionTransaction.ts";
import { queryClient } from "../../src/app/interfaceConfig.ts";
import { l1StateQueryKey } from "../../src/app/queries.ts";
import type { WalletConfig } from "../../src/shared/utils.ts";
import { activeTxInfo, state } from "./fixtures/transaction.ts";

const txHash = `0x${"ab".repeat(32)}` as const;
const waiting = "Transaction sent. Waiting for network confirmation...";
const retrying = "Transaction sent. Retrying network confirmation...";

const { buildConversionTransaction, commitTransaction } = vi.hoisted(() => ({
  buildConversionTransaction: vi.fn<typeof ickb.buildConversionTransaction>(),
  commitTransaction: vi.fn<typeof ickb.commitTransaction>(),
}));

vi.mock(import("@ickb/sdk"), async (importActual) => {
  const { ickb: actual } = await importActual();
  return { ickb: { ...actual, buildConversionTransaction, commitTransaction } };
});

/** Every build from here on returns `result`. */
function building(result: ickb.ConversionTransactionResult): void {
  buildConversionTransaction.mockImplementation(async () => {
    await Promise.resolve();
    return result;
  });
}

/** Every commit from here on yields `steps`. */
function committing(...steps: ickb.CommitStep[]): void {
  commitTransaction.mockImplementation(async function* () {
    for (const step of steps) {
      await Promise.resolve();
      yield step;
    }
  });
}

const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

// Logged causes, kept off the test output.
const log = vi.spyOn(console, "error").mockReturnValue();

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  committing(
    { ok: true, status: "sent", txHash },
    { ok: true, status: "committed", txHash },
  );
  building(activeTxInfo("22"));
});

describe("transact fresh preview boundary", () => {
  it("freezes, then commits only the freshly rebuilt transaction", async () => {
    committing(
      { ok: true, status: "sent", txHash },
      { ok: true, status: "committed", txHash },
    );
    vi.useFakeTimers();
    const cachedTx = activeTxInfo("11").tx;
    const freshTxInfo = activeTxInfo("22", {
      networkFee: 9n,
      readyAt: new Date(123),
      conversionKind: "direct-plus-order",
    });
    building(freshTxInfo);
    const fresh = freshState();
    const calls = transactionCalls(fresh);
    const earlierTask = vi.fn<() => void>();
    setTimeout(earlierTask, 0);
    const promise = transact(calls);

    await vi.runAllTimersAsync();
    await promise;

    expect(earlierTask.mock.invocationCallOrder[0]).toBeLessThan(
      commitTransaction.mock.invocationCallOrder[0] ?? 0,
    );

    expect(calls.refreshState).toHaveBeenCalledTimes(1);
    expect(buildConversionTransaction).toHaveBeenCalledExactlyOnceWith(
      calls.walletConfig.signer,
      fresh,
      "ckb-to-ickb",
      1n,
    );
    // The attempt starts clean of the last one's outcome.
    expect(calls.update).toHaveBeenNthCalledWith(1, {
      phase: "preparing",
      message: "Preparing preview...",
      failure: "",
      confirmation: "",
    });
    expect(values(calls, "frozenPreview")).toEqual([freshTxInfo, undefined]);
    const frozenAt = vi
      .mocked(calls.update)
      .mock.calls.findIndex(([patch]) => patch.frozenPreview === freshTxInfo);
    expect(vi.mocked(calls.update).mock.invocationCallOrder[frozenAt]).toBeLessThan(
      commitTransaction.mock.invocationCallOrder[0] ?? 0,
    );
    expect(commitTransaction).toHaveBeenCalledTimes(1);
    expect(commitTransaction.mock.calls[0]?.[0]).toBe(calls.walletConfig.signer);
    // The whole build result goes to the commit, so its deadline cannot be dropped.
    expect(commitTransaction.mock.calls[0]?.[1]).toBe(freshTxInfo);
    expect(commitTransaction.mock.calls[0]?.[1].tx).not.toBe(cachedTx);
    expect(values(calls, "message")).toContain(waiting);
    // The confirmation outlives the attempt, kept with the reset draft.
    expect(calls.formReset).toHaveBeenCalledExactlyOnceWith(
      `Transaction confirmed. Hash: ${txHash}`,
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: l1StateQueryKey(calls.walletConfig),
      exact: true,
    });
    expect(values(calls, "phase")).toEqual([
      "preparing",
      "signing",
      "confirming",
      "idle",
    ]);
  });

  it("surfaces refresh failure and unlocks without sending", async () => {
    const calls = transactionCalls();
    calls.refreshState.mockResolvedValueOnce(undefined);

    await transact(calls);

    // The query cache logged the read's error.
    expect(values(calls, "failure").at(-1)).toBe("Unable to load iCKB data");
    expect(log).not.toHaveBeenCalled();
    expect(values(calls, "frozenPreview")).toEqual([]);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(calls.formReset).not.toHaveBeenCalled();
    expect(values(calls, "phase")).toEqual(["preparing", "idle"]);
  });

  it("refuses a refreshed preview that failed, without freezing it", async () => {
    building({ ok: false, reason: "insufficient-ckb" });
    const calls = transactionCalls();

    await transact(calls);

    expect(values(calls, "failure").at(-1)).toBe("More CKB than you have");
    expect(values(calls, "frozenPreview")).toEqual([]);
    expect(values(calls, "phase")).toEqual(["preparing", "idle"]);
    expect(commitTransaction).not.toHaveBeenCalled();
  });
});

describe("transact commit steps", () => {
  it.each([
    [0n, "Collects everything that was converting."],
    [1n, "Collects what is ready, the rest keeps converting."],
  ])(
    "names what stays converting after a collection, with %i CKB converting",
    async (ckbConverting, intent) => {
      building({ ...activeTxInfo("22"), conversionKind: "collect-only" });
      const calls = transactionCalls(state({ hasCollectable: true, ckbConverting }));

      await transact(calls);

      expect(values(calls, "message")[1]).toBe(intent);
    },
  );

  it("logs a sent or pending step's cause and shows a retry, never the hash", async () => {
    committing(
      { ok: true, status: "sent", txHash, cause: new TypeError("fetch failed") },
      { ok: true, status: "pending", txHash },
      { ok: true, status: "pending", txHash, cause: new Error("node lagging") },
      { ok: true, status: "committed", txHash },
    );
    const calls = transactionCalls();

    await transact(calls);

    expect(log.mock.calls).toEqual([
      [new TypeError("fetch failed")],
      [new Error("node lagging")],
    ]);
    expect(values(calls, "message")).toEqual([
      "Preparing preview...",
      "Part converts at a fixed time, the rest when a bot fills it, estimated below. Includes 295 CKB of cell space, returned when collected. Also collects converted funds.",
      retrying,
      waiting,
      retrying,
    ]);
    expect(values(calls, "failure").at(-1)).toBe("");
    expect(calls.formReset).toHaveBeenCalledTimes(1);
  });

  it("releases the preview on a declined signature, showing no failure", async () => {
    committing({
      ok: false,
      reason: "not-signed",
      txHash,
      cause: new Error("User rejected"),
    });
    const calls = transactionCalls();

    await transact(calls);

    // The draft returns as it was: a message set now would never render once released.
    expect(values(calls, "message")).toHaveLength(2);
    expect(values(calls, "failure").at(-1)).toBe("");
    expect(values(calls, "frozenPreview").at(-1)).toBeUndefined();
    expect(calls.formReset).not.toHaveBeenCalled();
    expect(values(calls, "phase")).toEqual(["preparing", "signing", "idle"]);
  });

  it.each([
    {
      step: { ok: false, reason: "expired", txHash },
      failure:
        "The conversion's deadline passed while you were signing. Nothing was sent. Review the refreshed preview and sign again.",
    },
    {
      step: { ok: false, reason: "abandoned", txHash, cause: new Error("fetch failed") },
      failure: `The conversion's deadline passed before the network took the transaction, so it will not be sent again. It may still confirm: check it on the explorer. Hash: ${txHash}`,
    },
    {
      step: { ok: false, reason: "rejected", txHash, cause: new Error("dead input") },
      failure: `Transaction rejected: dead input. Hash: ${txHash}`,
    },
    {
      step: { ok: false, reason: "rejected", txHash },
      failure: `Transaction rejected: the network gave no reason. Hash: ${txHash}`,
    },
  ] satisfies Array<{ step: ickb.CommitStep; failure: string }>)(
    "releases the unchanged form with a message on $step.reason",
    async ({ step, failure }) => {
      committing({ ok: true, status: "sent", txHash }, step);
      const calls = transactionCalls();

      await transact(calls);

      expect(values(calls, "failure").at(-1)).toBe(failure);
      expect(values(calls, "frozenPreview").at(-1)).toBeUndefined();
      expect(calls.formReset).not.toHaveBeenCalled();
      expect(invalidateQueries).not.toHaveBeenCalled();
      expect(values(calls, "phase").at(-1)).toBe("idle");
    },
  );

  it("shows a build that throws at the click as something gone wrong", async () => {
    const failure = new Error("planner failed");
    buildConversionTransaction.mockRejectedValue(failure);
    const calls = transactionCalls();

    await transact(calls);

    expect(values(calls, "failure").at(-1)).toBe(
      "Something went wrong. Please try again later.",
    );
    expect(log).toHaveBeenCalledExactlyOnceWith(failure);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(values(calls, "phase")).toEqual(["preparing", "idle"]);
  });

  it("shows a failure the commit throws before its broadcast", async () => {
    commitTransaction.mockImplementation(() => {
      throw new Error("Signer altered the transaction inputs, outputs or outputs data");
    });
    const calls = transactionCalls();

    await transact(calls);

    expect(values(calls, "failure").at(-1)).toBe(
      "Something went wrong. Please try again later.",
    );
    expect(log).toHaveBeenCalledExactlyOnceWith(
      new Error("Signer altered the transaction inputs, outputs or outputs data"),
    );
    expect(values(calls, "frozenPreview").at(-1)).toBeUndefined();
    expect(values(calls, "phase")).toEqual(["preparing", "signing", "idle"]);
  });
});

function transactionCalls(fresh = freshState()): Parameters<typeof transact>[0] & {
  refreshState: ReturnType<typeof vi.fn<() => Promise<ickb.State | undefined>>>;
} {
  return {
    refreshState: vi.fn(async () => {
      await Promise.resolve();
      return fresh;
    }),
    isCkb2Udt: true,
    amount: 1n,
    update: vi.fn<(patch: Partial<AttemptState>) => void>(),
    formReset: vi.fn<(confirmation: string) => void>(),
    walletConfig: walletConfig(),
  };
}

/** What an attempt set `key` to, in order. */
function values<K extends keyof AttemptState>(
  calls: Parameters<typeof transact>[0],
  key: K,
): Array<Partial<AttemptState>[K]> {
  return vi
    .mocked(calls.update)
    .mock.calls.flatMap(([patch]) => (key in patch ? [patch[key]] : []));
}

/** A fresh state with something to collect. */
function freshState(): ickb.State {
  return state({ hasCollectable: true });
}

function walletConfig(): WalletConfig {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- Minimal wallet config double exposes only fields read by transaction lifecycle code.
  return { address: "ckt1test", chain: "testnet", signer: {} } as unknown as WalletConfig;
}
