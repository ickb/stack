import { ccc } from "@ckb-ccc/ccc";
import type { ickb } from "@ickb/sdk";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState, type JSX, type ReactNode } from "react";
import {
  explorerUrl,
  type SendableTx,
  type TxInfo,
  type WalletConfig,
} from "../shared/utils.ts";
import { ActionLayout } from "./ActionLayout.tsx";
import {
  actionLabel,
  actionMessage,
  failureMessage,
  readyLabel,
  type Converting,
} from "./actionStatus.ts";
import type { AttemptState } from "./actionTransaction.ts";
import { buildTransactionPreview } from "./transaction.ts";

// A preview completes a real transaction, so it waits for a pause in editing.
const PREVIEW_SETTLE_MS = 300;
// The query retries no build, but the next account read, a poll, builds a preview again.
const previewUnavailable: TxInfo = {
  ok: false,
  error: "Couldn't prepare the transaction. Retrying...",
};

type ActionProps = Readonly<{
  isCkb2Udt: boolean;
  amount: bigint | undefined;
  amountError: string;
  walletConfig: WalletConfig;
  /** The wallet session's attempt, which outlives this view. */
  attempt: AttemptState;
  /** Starts an attempt in the wallet session. */
  onAction: () => void;
  l1State: ickb.State | undefined;
  /** When the account query last read `l1State`: each read gets its own preview. */
  stateUpdatedAt: number;
  isStateFetching: boolean;
  stateError: Error | null;
  retryState: () => void;
}>;

export default function Action({
  isCkb2Udt,
  amount,
  amountError,
  walletConfig,
  attempt,
  onAction,
  l1State,
  stateUpdatedAt,
  isStateFetching,
  stateError,
  retryState,
}: ActionProps): JSX.Element {
  const { phase, message, failure, confirmation, frozenPreview } = attempt;
  const isFrozen = phase !== "idle";
  const commitLabel = {
    idle: undefined,
    preparing: undefined,
    signing: "Waiting for signature...",
    confirming: "Confirming...",
  }[phase];
  // The preview completes a real transaction, so it follows the amount only once typing settles.
  const settledAmount = useSettled(amount, PREVIEW_SETTLE_MS);
  const txPreviewQuery = useQuery({
    queryKey: [
      walletConfig.chain,
      walletConfig.address,
      // Any name apart from the other queries' keys works.
      // Stryker disable next-line StringLiteral: see above.
      "txInfo",
      stateUpdatedAt,
      isCkb2Udt,
      // The query's key hashing has no bigint.
      String(settledAmount),
    ],
    queryFn:
      l1State === undefined || settledAmount === undefined
        ? skipToken
        : async (): Promise<TxInfo> =>
            buildTransactionPreview(l1State, isCkb2Udt, settledAmount, walletConfig),
    enabled: !isFrozen,
    // A build completes a real transaction, so a failed one is shown, not retried.
    retry: false,
  });
  if (l1State === undefined) {
    return missingStateActionLayout(stateError, isStateFetching, retryState);
  }

  // A build that threw shows as unavailable; the query cache has logged its error.
  const preview =
    frozenPreview ?? (txPreviewQuery.isError ? previewUnavailable : txPreviewQuery.data);
  const isFetching = isStateFetching || txPreviewQuery.isFetching;
  const isValid = preview?.ok === true;
  // Until the typed amount settles, the preview shown, if any, is the previous amount's.
  const isUnsettled = settledAmount !== amount;
  const { hasCollectable } = l1State;
  const hasConverting = l1State.ckbConverting > 0n;
  const maturity = maturityLabel(preview, l1State, hasConverting);
  const actionText = commitLabel ?? actionLabel(amount, hasCollectable);
  const messageText = actionMessage(preview, {
    amount,
    amountError,
    failure,
    confirmation,
    hasCollectable,
    hasConverting,
    isFrozen,
    isStateFetching,
    // A settled amount's preview is fetching from the render that asks for it, and a build
    // reports refusals as data: no preview outside both is one refused.
    isPreviewPreparing: txPreviewQuery.isFetching || isUnsettled,
    message,
  });
  // A request needs a valid, settled preview and no attempt under way. An invalid amount
  // settles to no preview.
  const isActionDisabled = isFrozen || isFetching || isUnsettled || !isValid;
  const isActionDone = !isFetching && !isFrozen;

  return (
    <ActionLayout
      action={actionText}
      disabled={isActionDisabled}
      isDone={isActionDone}
      onAction={onAction}
      message={linkedHash(messageText, walletConfig.chain)}
      // Everything the conversion costs, the same sum as NervDAO's Fee: what the order gives
      // up to a bot plus the network fee.
      fee={isValid ? `${ccc.fixedPointToString(costOf(preview))} CKB` : "..."}
      maturity={maturity}
    />
  );
}

/**
 * The "Ready:" value of what is converting and the previewed conversion together. The
 * positions date what is converting when the preview has nothing to sign, so it shows
 * whenever something is. Counted from the clock: the SDK keeps the chain's time to itself.
 */
function maturityLabel(
  preview: TxInfo | undefined,
  state: ickb.State,
  hasConverting: boolean,
): string {
  if (preview === undefined || (!preview.ok && !hasConverting)) {
    return "...";
  }
  const converting: Converting[] = state.positions.flatMap((position) =>
    position.collectable === "all" ? [] : [position],
  );
  if (preview.ok && preview.conversionKind !== "collect-only") {
    converting.push(preview);
  }
  return readyLabel(converting, Date.now());
}

/** Everything a transaction costs: a collection only its network fee. */
function costOf(preview: SendableTx): bigint {
  return preview.conversionKind === "collect-only"
    ? preview.networkFee
    : preview.conversionFee + preview.networkFee;
}

/**
 * The status with the hash right after its leading "Transaction", a failure's warning sign
 * before it, linked to the explorer, shortened as NervDAO shows it. Only that leading hash:
 * a node's rejection reason can name other hashes, an out point's included.
 */
function linkedHash(status: string, chain: WalletConfig["chain"]): ReactNode {
  // Split on its one match: the empty text before it, then the groups. `.*` with `s`
  // reaches the end, so no `$` is needed.
  const [, lead, txHash, rest] = status.split(
    /^((?:⚠\u{FE0E} )?Transaction )(0x[\da-f]{64})( .*)/su,
    4,
  );
  return txHash === undefined ? (
    status
  ) : (
    <>
      {lead}
      <a
        href={explorerUrl(chain, `transaction/${txHash}`)}
        target="_blank"
        rel="noopener noreferrer"
        title={txHash}
        className="rounded whitespace-nowrap text-ickb-action hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action"
      >
        {`${txHash.slice(0, 6)}…${txHash.slice(-4)}`} {"↗\u{FE0E}"}
      </a>
      {rest}
    </>
  );
}

/** The value as it was `delayMs` ago, unless it has kept changing since. */
function useSettled<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return (): void => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

function missingStateActionLayout(
  stateError: Error | null,
  isStateFetching: boolean,
  retryState: () => void,
): JSX.Element {
  const hasStateError = stateError !== null;
  return (
    <ActionLayout
      action={hasStateError ? "Retry" : "request conversion"}
      disabled={!hasStateError}
      isDone={!isStateFetching}
      onAction={hasStateError ? retryState : undefined}
      message={
        hasStateError
          ? failureMessage("Couldn't load your balances")
          : "Loading your balances..."
      }
      fee="..."
      maturity="..."
    />
  );
}
