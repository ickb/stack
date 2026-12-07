import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";

import { headerLike, offlineTestnetClient, StubClient } from "@ickb/testkit";
import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  getL1State,
  l1StateOptions,
  l1StateQueryKey,
  quoteStateOptions,
} from "../../src/app/queries.ts";
import { state as sampledState } from "../action/fixtures/transaction.ts";
import { testSigner, walletConfigReading } from "./fixtures/query.ts";

// The SDK's read and build are its own tests'; here each test serves the signer's state
// and a refused build.
vi.mock(import("@ickb/sdk"), async (importOriginal) => {
  const { ickb: actual } = await importOriginal();
  return {
    ickb: {
      ...actual,
      readState: vi.fn(),
      buildConversionTransaction: vi.fn(),
    },
  };
});

// Without a window TanStack Query takes Node for a server and schedules no polling.
environmentManager.setIsServer(() => false);

function itKeysL1StateByAccountLocks(): void {
  it("keys L1 state by the wallet config object, not its shape", () => {
    const walletConfig = { chain: "testnet", address: "ckt1same" } as const;
    const key = l1StateQueryKey(walletConfig);

    expect(key).toEqual(["testnet", "ckt1same", key[2], "l1State"]);
    expect(l1StateQueryKey(walletConfig)).toEqual(key);
    expect(l1StateQueryKey({ ...walletConfig })).not.toEqual(key);
  });
}

function itPollsLiveStateUnlessFrozen(): void {
  it("polls live state every minute unless a transaction is frozen", () => {
    const walletConfig = {
      ...walletConfigReading(sampledState()),
      cccClient: offlineTestnetClient(),
      signer: testSigner(),
      address: "ckt1same",
    } satisfies Parameters<typeof l1StateOptions>[0];

    expect(l1StateOptions(walletConfig, false).enabled).toBe(true);
    expect(l1StateOptions(walletConfig, true).enabled).toBe(false);
    expect(l1StateOptions(walletConfig, false).refetchInterval).toBe(60_000);
  });
}

function itRunsL1StateOptionsQuery(): void {
  it("runs L1 state through the query option function", async () => {
    const options = l1StateOptions(
      walletConfigReading(sampledState({ apyPercent: 4.2 })),
      false,
    );

    await expect(options.queryFn()).resolves.toMatchObject({ apyPercent: 4.2 });
  });
}

function itQuotesEachClientsTip(): void {
  it("quotes each client's tip, read again every minute", async () => {
    vi.useFakeTimers();
    const tipReads: bigint[] = [];
    const tipClient = (timestamp: bigint): ccc.Client =>
      new StubClient({
        getTipHeader: async (): Promise<ccc.ClientBlockHeader> => {
          await Promise.resolve();
          tipReads.push(timestamp);
          return headerLike({
            timestamp,
            dao: { ar: 10000000000000000n, c: 0n, s: 0n, u: 0n },
          });
        },
      });
    const queryClient = new QueryClient();
    const observer = new QueryObserver(
      queryClient,
      quoteStateOptions({ chain: "testnet", cccClient: tipClient(25n) }),
    );
    const unsubscribe = observer.subscribe(vi.fn<() => void>());
    await vi.advanceTimersByTimeAsync(0);

    const state = observer.getCurrentResult().data;
    expect(state?.exchangeRatio.ckbScale).toBe(10000000000000000n);
    expect(state?.exchangeRatio.udtScale).toBe(10008200000000000n);
    expect(state?.tipTimestamp).toBe(25n);
    expect(tipReads).toEqual([25n]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tipReads).toEqual([25n, 25n]);
    // Another client, as on a switched chain, reads its own tip rather than this quote.
    await expect(
      queryClient.query({
        ...quoteStateOptions({ chain: "testnet", cccClient: tipClient(26n) }),
        staleTime: "static",
      }),
    ).resolves.toMatchObject({ tipTimestamp: 26n });
    unsubscribe();
    queryClient.clear();
  });
}

describe("getL1State", () => {
  itKeysL1StateByAccountLocks();
  itPollsLiveStateUnlessFrozen();
  itRunsL1StateOptionsQuery();
  itQuotesEachClientsTip();
});

it("serves the signer's read with the app's preview and converting flag", async () => {
  const read = sampledState({
    ckbNative: ccc.fixedPointFrom(50),
    ckbConvertible: ccc.fixedPointFrom(50),
  });
  const walletConfig = walletConfigReading(read);

  const state = await getL1State(walletConfig);

  expect(ickb.readState).toHaveBeenCalledWith(walletConfig.signer);
  expect(state).toMatchObject({ ...read, hasConverting: false });
  expect(state.stateId).toMatch(/^\d+$/u);
  // The fixture SDK refuses every build as short of CKB.
  await expect(state.txBuilder(true, 1n)).resolves.toMatchObject({
    error: "More CKB than you have",
  });
});

it("flags CKB still converting: a withdrawal or an order stays after the next collection", async () => {
  // Collectable funds alone leave nothing converting.
  const collectable = await getL1State(
    walletConfigReading(sampledState({ ckbCollectable: 1n, ickbConverting: 0n })),
  );
  const converting = await getL1State(
    walletConfigReading(sampledState({ ckbConverting: 1n })),
  );

  expect(collectable.hasConverting).toBe(false);
  expect(converting.hasConverting).toBe(true);
});

it("gives every fetch its own stateId, so each poll rebuilds the preview", async () => {
  const first = await getL1State(walletConfigReading(sampledState()));
  const second = await getL1State(walletConfigReading(sampledState()));

  expect(first.stateId).not.toBe(second.stateId);
});
