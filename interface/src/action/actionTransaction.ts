import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import { queryClient } from "../app/interfaceConfig.ts";
import { l1StateQueryKey } from "../app/queries.ts";
import type { SendableTx, WalletConfig } from "../shared/utils.ts";
import { transactionIntentMessage } from "./actionStatus.ts";
import { buildTransactionPreview } from "./transaction.ts";

const expiredMessage =
  "The conversion's deadline passed while you were signing. Nothing was sent. Review the refreshed preview and sign again.";

/** Where the session's attempt is: none, building its preview, signing, or confirming. */
export type AttemptPhase = "idle" | "preparing" | "signing" | "confirming";

/** What the session's attempt shows, owned by the wallet session, not by a view. */
export interface AttemptState {
  readonly phase: AttemptPhase;
  readonly message: string;
  readonly failure: string;
  /** The last commit's confirmation, kept like the failure but shown as no failure. */
  readonly confirmation: string;
  /**
   * The transaction the attempt commits. The account read it was built from holds still until
   * the attempt ends, so a view reads that state from the account query.
   */
  readonly frozenPreview: SendableTx | undefined;
}

export interface TransactionCallbacks {
  readonly freezePreview: (preview: SendableTx | undefined) => void;
  readonly setMessage: (message: string) => void;
  readonly setFailure: (message: string) => void;
  readonly setPhase: (phase: AttemptPhase) => void;
  /** Clears the draft, showing `confirmation` until the next attempt or an edit. */
  readonly formReset: (confirmation: string) => void;
  readonly walletConfig: WalletConfig;
}

interface TransactParams extends TransactionCallbacks {
  /** The account read again, or undefined when that read failed. */
  readonly refreshState: () => Promise<ickb.State | undefined>;
  readonly isCkb2Udt: boolean;
  readonly amount: bigint;
}

/**
 * Builds the conversion from fresh state, then commits it to its last step, as a bank
 * transfer holds the screen until it settles: nothing stops it, a reload is the only escape.
 */
export async function transact({
  refreshState,
  isCkb2Udt,
  amount,
  ...callbacks
}: TransactParams): Promise<void> {
  try {
    callbacks.setFailure("");
    callbacks.setPhase("preparing");
    callbacks.setMessage("Preparing preview...");
    const state = await refreshState();
    if (state === undefined) {
      callbacks.setFailure("Unable to load iCKB data");
      return;
    }
    const txInfo = await buildTransactionPreview(
      state,
      isCkb2Udt,
      amount,
      callbacks.walletConfig,
    );
    if (!txInfo.ok) {
      callbacks.setFailure(txInfo.error);
      return;
    }
    callbacks.freezePreview(txInfo);
    callbacks.setMessage(
      transactionIntentMessage(txInfo, state.hasCollectable, state.ckbConverting > 0n),
    );
    // A task, not a microtask: React commits the frozen preview in a scheduled task. When
    // every read before the signature answers from cache, the commit could otherwise open the
    // wallet over the live preview.
    await ccc.sleep(0);
    callbacks.setPhase("signing");
    for await (const step of ickb.commitTransaction(
      callbacks.walletConfig.signer,
      txInfo,
    )) {
      if (step.ok && step.status === "committed") {
        await completeConfirmedTransaction(step.txHash, callbacks);
      } else if (step.ok) {
        // `sent`, the first of these, comes once the wallet has signed.
        callbacks.setPhase("confirming");
        callbacks.setMessage(waitingMessage(step));
      } else if (step.reason === "not-signed") {
        // Declining is the user's choice, not a failure: the draft returns as it was.
        callbacks.freezePreview(undefined);
      } else {
        // The preview is released and the next one rebuilds from a fresh state read.
        callbacks.setFailure(failureMessage(step.reason, step));
        callbacks.freezePreview(undefined);
      }
    }
  } catch (error) {
    // Nothing was sent: the SDK throws only before the broadcast. The failure shows in the
    // message's place until the next attempt sets both.
    console.error(error);
    callbacks.setFailure("Something went wrong. Please try again later.");
    callbacks.freezePreview(undefined);
  } finally {
    callbacks.setPhase("idle");
  }
}

/** A sent or pending step. A cause is logged, not shown: the commit retries by itself. */
function waitingMessage({ cause }: ickb.CommitStep): string {
  if (cause === undefined) {
    return "Transaction sent. Waiting for network confirmation...";
  }
  console.error(cause);
  return "Transaction sent. Retrying network confirmation...";
}

function failureMessage(
  reason: "expired" | "abandoned" | "rejected",
  { txHash, cause }: ickb.CommitStep,
): string {
  return {
    expired: expiredMessage,
    abandoned: `The conversion's deadline passed before the network took the transaction, so it will not be sent again. It may still confirm: check it on the explorer. Hash: ${txHash}`,
    rejected: `Transaction rejected: ${cause?.message ?? "the network gave no reason"}. Hash: ${txHash}`,
  }[reason];
}

async function completeConfirmedTransaction(
  txHash: ccc.Hex,
  { freezePreview, formReset, walletConfig }: TransactionCallbacks,
): Promise<void> {
  await queryClient.invalidateQueries({
    queryKey: l1StateQueryKey(walletConfig),
    exact: true,
  });
  formReset(`Transaction confirmed. Hash: ${txHash}`);
  freezePreview(undefined);
}
