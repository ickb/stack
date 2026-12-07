import type { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import { headerLike, StubClient } from "@ickb/testkit";
import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { l1StateOptions, quoteStateOptions } from "../../src/app/queries.ts";
import type { WalletConfig } from "../../src/shared/utils.ts";
import { state, testSigner } from "../action/fixtures/transaction.ts";

// The SDK's read is its own tests'; here each test serves the signer's state.
vi.mock(import("@ickb/sdk"), async (importOriginal) => {
  const { ickb: actual } = await importOriginal();
  return { ickb: { ...actual, readState: vi.fn() } };
});

// Without a window TanStack Query takes Node for a server and schedules no polling.
environmentManager.setIsServer(() => false);

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the account query", () => {
  it("reads each wallet config apart, even one of the same shape", async () => {
    vi.mocked(ickb.readState).mockResolvedValue(state());
    const config = walletConfig();
    const queryClient = new QueryClient();
    const cached = async (walletConfig: WalletConfig): Promise<ickb.State> =>
      queryClient.query({ ...l1StateOptions(walletConfig, false), staleTime: "static" });

    await cached(config);
    await cached(config);
    expect(ickb.readState).toHaveBeenCalledTimes(1);
    await cached({ ...config });
    expect(ickb.readState).toHaveBeenCalledTimes(2);
  });
});

describe("the quote query", () => {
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

    const quote = observer.getCurrentResult().data;
    expect(quote?.exchangeRatio.ckbScale).toBe(10000000000000000n);
    expect(quote?.exchangeRatio.udtScale).toBe(10008200000000000n);
    expect(quote?.tipTimestamp).toBe(25n);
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
});

function walletConfig(): WalletConfig {
  return { chain: "testnet", signer: testSigner(), address: "ckt1test" };
}
