import { ccc } from "@ckb-ccc/core";
import { CHAINS, type SupportedChain } from "../../../src/constants.ts";
import type { CommitStep } from "../../../src/send/commit_transaction.ts";
import { CACHE_SIZES } from "../../../src/utils/utils.ts";

/**
 * How long after `sent` the bot and the generator follow a commit before leaving a clean
 * pending transaction to the next build. Two minutes covers every commit the testnet bot
 * journalled from 15 October to 11 November 2026 (526 commits, 89 s at most).
 */
export const COMMIT_BUDGET_MS = 120_000;

/**
 * How long one RPC request waits on an endpoint before trying the next. It bounds a read in
 * flight, which the commit budget doesn't: a read waits at most this per configured endpoint.
 * CCC 1.24's default, set here so that a CCC update can't silently change it.
 */
export const RPC_TIMEOUT_MS = 30_000;

/**
 * Follows a commit's steps to its end, or to a clean pending step {@link COMMIT_BUDGET_MS}
 * past `sent`, reporting each to the caller. The budget is checked at each step, so the
 * follow ends at the first step past it, a read in flight bounded by {@link RPC_TIMEOUT_MS}.
 * A step that sent nothing, a rejection or a failed read throws, after `failed`: the caller
 * recovers by exiting, and the next process rebuilds from committed state.
 */
export async function followCommit(
  steps: AsyncIterable<CommitStep>,
  on: {
    sent: (step: CommitStep) => void;
    failed?: (step: CommitStep) => void;
    committed: (step: CommitStep) => void;
    unresolved?: (step: CommitStep) => void;
  },
): Promise<void> {
  // On the monotonic clock: a wall clock stepped back would stretch the budget by the step.
  // Replaced at `sent`, which comes before any pending step.
  let sentAt = performance.now();
  for await (const step of steps) {
    const outcome = step.ok ? step.status : step.reason;
    if (outcome === "sent") {
      on.sent(step);
      sentAt = performance.now();
      continue;
    }
    if (!step.ok || step.cause !== undefined) {
      on.failed?.(step);
      throw new Error(`Transaction ${step.txHash} ${outcome}`, { cause: step });
    }
    if (outcome === "committed") {
      on.committed(step);
      return;
    }
    // A send still pending is no failure: the next build replaces it at the node when it
    // pays enough more.
    if (performance.now() - sentAt >= COMMIT_BUDGET_MS) {
      on.unresolved?.(step);
      return;
    }
  }
}

/**
 * Refuses an RPC client whose genesis is not `chain`'s: the one identity check a public
 * client needs, since its class already fixes the address prefix. Transport failures
 * propagate as thrown, and the JSON-line normalizer logs them whole.
 */
export async function verifyChainPreflight(
  client: ccc.Client,
  chain: SupportedChain,
): Promise<void> {
  const genesis = await client.getHeaderByNumber(0n);
  if (genesis === undefined) {
    throw new Error(`Missing ${chain} genesis header`);
  }
  const expected = CHAINS[chain].genesisHash;
  if (genesis.hash !== expected) {
    throw new Error(
      `Invalid ${chain} RPC chain identity: genesis hash expected ${expected} observed ${genesis.hash}`,
    );
  }
}

/**
 * Opens the public client for one chain, owned by the caller: the configured `rpcUrls` are
 * the only endpoints, tried in the order given. The SDK verifies what it reads through it. The
 * caller disposes the owner when it is done, so the sockets close and the process can exit.
 * `cache` defaults to CCC's memory cache at the SDK's sizes.
 */
export function createPublicClient(
  chain: SupportedChain,
  rpcUrls: readonly [string, ...string[]],
  cache: ccc.ClientCache = new ccc.ClientCacheMemory(...CACHE_SIZES),
): ccc.Owner<ccc.Client> {
  return (chain === "mainnet" ? ccc.ClientPublicMainnet : ccc.ClientPublicTestnet).open({
    cache,
    urls: rpcUrls,
    timeout: RPC_TIMEOUT_MS,
  });
}
