import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import { queryClient } from "../app/interfaceConfig.ts";
import { l1StateQueryKey } from "../app/queries.ts";
import { errorMessageOf, type SendableTx, type WalletConfig } from "../shared/utils.ts";
import { transactionIntentMessage } from "./actionStatus.ts";
import { buildTransactionPreview } from "./transaction.ts";

const expiredMessage =
  "Signing took too long. No transaction was sent. Check the new figures and try again.";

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

interface TransactParams {
  /** Sets what the session's attempt shows. */
  readonly update: (patch: Partial<AttemptState>) => void;
  /** Clears the draft, showing `confirmation` until the next attempt or an edit. */
  readonly formReset: (confirmation: string) => void;
  readonly walletConfig: WalletConfig;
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
  update,
  formReset,
  walletConfig,
}: TransactParams): Promise<void> {
  try {
    update({
      phase: "preparing",
      message: "Preparing...",
      failure: "",
      confirmation: "",
    });
    const state = await refreshState();
    if (state === undefined) {
      update({ failure: "Couldn't load your balances" });
      return;
    }
    const txInfo = await buildTransactionPreview(state, isCkb2Udt, amount, walletConfig);
    if (!txInfo.ok) {
      // Not the attempt's failure: the live preview shows the same refusal and drops it once
      // a poll rebuilds past it, where a stored failure would outlive its cause.
      return;
    }
    update({
      frozenPreview: txInfo,
      message: transactionIntentMessage(
        txInfo,
        state.hasCollectable,
        state.ckbConverting > 0n,
      ),
    });
    // A task, not a microtask: React commits the frozen preview in a scheduled task. When
    // every read before the signature answers from cache, the commit could otherwise open the
    // wallet over the live preview.
    await ccc.sleep(0);
    update({ phase: "signing" });
    for await (const step of ickb.commitTransaction(walletConfig.signer, txInfo)) {
      if (step.ok && step.status === "committed") {
        await queryClient.invalidateQueries({
          queryKey: l1StateQueryKey(walletConfig),
          exact: true,
        });
        formReset(confirmationMessage(step.txHash, txInfo));
        update({ frozenPreview: undefined });
      } else if (step.ok) {
        // `sent`, the first of these, comes once the wallet has signed.
        update({ phase: "confirming", message: waitingMessage(step) });
      } else if (step.reason === "not-signed") {
        // Shown for a decline too: CCC has no shared code for one and a wallet's words change
        // with its version and language, so it can't be told from a connector that failed,
        // and whatever cause a user reports reaches a developer who can read it.
        console.error(step.cause);
        update({
          failure: `Not signed: ${errorMessageOf(step.cause)}`,
          frozenPreview: undefined,
        });
      } else if (step.reason === "inputs-pending") {
        // Not the attempt's failure, as a refused build: the released preview rebuilds and
        // shows it until that send settles.
        update({ frozenPreview: undefined });
      } else {
        // The preview is released and the next one rebuilds from a fresh state read.
        update({ failure: failureMessage(step.reason, step), frozenPreview: undefined });
      }
    }
  } catch (error) {
    // Nothing was sent: the SDK throws only before the broadcast. The failure shows in the
    // message's place until the next attempt sets both.
    console.error(error);
    update({
      failure: "Something went wrong. No transaction was sent. Try again later.",
      frozenPreview: undefined,
    });
  } finally {
    update({ phase: "idle" });
  }
}

/**
 * A sent or pending step, with the hash so that a reload can still find the transaction. A
 * cause is logged, not shown: the commit retries by itself, and the transaction may still
 * confirm, so a retry reads as the send it follows.
 */
function waitingMessage({ txHash, cause }: ickb.CommitStep): string {
  if (cause !== undefined) {
    console.error(cause);
  }
  return `Transaction ${txHash} sent. Waiting for confirmation...`;
}

/** A collection is done once confirmed; a conversion request has only started converting. */
function confirmationMessage(txHash: ccc.Hex, txInfo: SendableTx): string {
  return `Transaction ${txHash} confirmed. ${txInfo.conversionKind === "collect-only" ? "Collected." : "Converting."}`;
}

function failureMessage(
  reason: "expired" | "abandoned" | "rejected",
  { txHash, cause }: ickb.CommitStep,
): string {
  if (reason === "rejected" && cause !== undefined) {
    // Logged as well as shown, as a declined signature is: the message keeps only the cause's
    // text, not its fields, such as the node's raw reason.
    console.error(cause);
  }
  return {
    expired: expiredMessage,
    abandoned: `Transaction ${txHash} wasn't accepted by the network in time. It may still confirm: check it before trying again.`,
    // The cause is a sentence of its own, as it came: never stripped or reworded.
    rejected:
      cause === undefined
        ? `Transaction ${txHash} rejected.`
        : `Transaction ${txHash} rejected. ${cause.message}`,
  }[reason];
}
