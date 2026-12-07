import { ccc } from "@ckb-ccc/core";
import { vi, type MockInstance } from "vitest";
import type { BroadcastDeadline } from "../../../src/dao.ts";
import { withInternal } from "../../../src/internal.ts";
import type { commitTransaction } from "../../../src/send/commit_transaction.ts";
import { hash, headerLike } from "../../transaction/base/support/sdk_core_support.ts";

export const TX_HASH = hash("81");
export const PREPARED_HASH = hash("82");
export const TIP_EPOCH = ccc.Epoch.from([10n, 0n, 1n]);

/** An empty transaction as the build returns it, with its send deadline if any. */
export function built(
  broadcastBefore?: BroadcastDeadline,
): Parameters<typeof commitTransaction>[1] {
  return withInternal(
    { tx: ccc.Transaction.default(), networkFee: 0n },
    { broadcastBefore },
  );
}

export function duplicatedTransaction(
  txHash: ccc.Hex,
): ccc.ErrorClientDuplicatedTransaction {
  return new ccc.ErrorClientDuplicatedTransaction(
    { code: -1107, data: `Duplicated(Byte32(${txHash}))` },
    txHash,
  );
}

export interface Node {
  status: string;
  reason: string | undefined;
  tip: ccc.ClientBlockHeader;
}

/**
 * A signer over an empty transaction, signed as `TX_HASH`, on a node whose status and tip
 * a test sets through `node`, its client holding a CCC memory cache; the clock is frozen at
 * the tip's date.
 */
export function commitFixture(): {
  signer: ccc.Signer;
  signed: ccc.Transaction;
  node: Node;
  request: ReturnType<
    typeof vi.fn<(method: string, params: unknown) => Promise<unknown>>
  >;
  send: ReturnType<typeof vi.fn<(tx: ccc.TransactionLike) => Promise<ccc.Hex>>>;
  cache: ccc.ClientCacheMemory;
  mark: MockInstance<ccc.ClientCacheMemory["markTransactions"]>;
  clear: MockInstance<ccc.ClientCacheMemory["clear"]>;
  prepareTransaction: ReturnType<typeof vi.fn<() => Promise<ccc.Transaction>>>;
  signOnlyTransaction: ReturnType<typeof vi.fn<() => Promise<ccc.Transaction>>>;
} {
  vi.useFakeTimers({ now: 0 });
  const prepared = ccc.Transaction.default();
  vi.spyOn(prepared, "hash").mockReturnValue(PREPARED_HASH);
  const signed = ccc.Transaction.default();
  vi.spyOn(signed, "hash").mockReturnValue(TX_HASH);
  const node: Node = {
    status: "unknown",
    reason: undefined,
    tip: headerLike(0n, { epoch: TIP_EPOCH, timestamp: 0n }),
  };
  const request = vi.fn<(method: string, params: unknown) => Promise<unknown>>(
    async () => {
      await Promise.resolve();
      return {
        transaction: null,
        tx_status: { status: node.status, reason: node.reason },
      };
    },
  );
  const send = vi.fn<(tx: ccc.TransactionLike) => Promise<ccc.Hex>>(async () => {
    await Promise.resolve();
    return TX_HASH;
  });
  // CCC's own cache, its calls observed.
  const cache = new ccc.ClientCacheMemory();
  const mark = vi.spyOn(cache, "markTransactions");
  const clear = vi.spyOn(cache, "clear");
  const client = {
    requestor: { request },
    getTipHeader: async (): Promise<ccc.ClientBlockHeader> => {
      await Promise.resolve();
      return node.tip;
    },
    sendTransactionNoCache: send,
    cache,
  };
  const prepareTransaction = vi.fn(async () => {
    await Promise.resolve();
    return prepared;
  });
  const signOnlyTransaction = vi.fn(async () => {
    await Promise.resolve();
    return signed;
  });
  const signer = { client, prepareTransaction, signOnlyTransaction };
  return {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- Focused fixture supplies only the signer and client members a commit calls.
    signer: signer as unknown as ccc.Signer,
    signed,
    node,
    request,
    send,
    cache,
    mark,
    clear,
    prepareTransaction,
    signOnlyTransaction,
  };
}
