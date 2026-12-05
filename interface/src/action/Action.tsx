import { ccc } from "@ckb-ccc/ccc";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState, type JSX, type ReactNode } from "react";
import type { L1StateType } from "../app/queries.ts";
import { explorerUrl, type TxInfo, type WalletConfig } from "../shared/utils.ts";
import { ActionLayout } from "./ActionLayout.tsx";
import {
  actionLabel,
  actionMessage,
  failureMessage,
  timeUntilMaturity,
  unavailableConversionMessage,
} from "./actionStatus.ts";
import type { AttemptState } from "./actionTransaction.ts";

const PREVIEW_SETTLE_MS = 300;

type ActionProps = Readonly<{
  isCkb2Udt: boolean;
  amount: bigint | undefined;
  amountError: string;
  walletConfig: WalletConfig;
  /** The wallet session's attempt, which outlives this view. */
  attempt: AttemptState;
  /** Starts an attempt in the wallet session. */
  onAction: () => void;
  l1State: L1StateType | undefined;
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
  isStateFetching,
  stateError,
  retryState,
}: ActionProps): JSX.Element {
  const { phase, message, failure, frozenPreview } = attempt;
  const isPreparing = phase === "preparing";
  const commitLabel = {
    idle: undefined,
    preparing: undefined,
    signing: "Waiting for signature...",
    confirming: "Confirming...",
  }[phase];
  const isCommitting = commitLabel !== undefined;
  const isFrozen = frozenPreview !== undefined;
  const isLocked = isPreparing || isFrozen;
  // While a preview is frozen its own sampled state stands in for the live one.
  const sampled = frozenPreview ?? l1State;
  // The preview completes a real transaction, so it follows the amount only once typing settles.
  const settledAmount = useSettled(amount, PREVIEW_SETTLE_MS);
  const txPreviewQuery = useQuery({
    queryKey: [
      walletConfig.chain,
      walletConfig.address,
      // Any name apart from the other queries' keys works.
      // Stryker disable next-line StringLiteral: see above.
      "txInfo",
      sampled?.stateId,
      isCkb2Udt,
      // The query's key hashing has no bigint.
      String(settledAmount),
    ],
    queryFn: previewBuilder(l1State, isCkb2Udt, settledAmount) ?? skipToken,
    enabled: !isLocked,
    retry: false,
  });
  if (l1State === undefined) {
    return missingStateActionLayout(stateError, isStateFetching, retryState);
  }

  const preview = frozenPreview?.txInfo ?? txPreviewQuery.data;
  const isFetching = isStateFetching || txPreviewQuery.isFetching;
  const isValid = preview?.ok === true;
  const state = sampled ?? l1State;
  const { hasCollectable, hasConverting } = state;
  const maturity = maturityLabel(preview, state);
  const actionText = commitLabel ?? actionLabel(amount, hasCollectable);
  const unavailableMessage = unavailableConversionMessage(amount ?? 0n);
  const messageText = actionMessage(preview, {
    amount,
    amountError,
    failure,
    hasCollectable,
    hasConverting,
    isFrozen,
    isPreparing,
    isStateFetching,
    isTxPreviewFetching: txPreviewQuery.isFetching,
    message,
    unavailableMessage,
  });
  // A request needs a valid, settled preview and no attempt under way.
  const isActionDisabled =
    isCommitting ||
    amount === undefined ||
    isPreparing ||
    isFetching ||
    isFrozen ||
    !isValid;
  const isActionDone = !isFetching && !(isPreparing || isCommitting);

  return (
    <ActionLayout
      action={actionText}
      disabled={isActionDisabled}
      isDone={isActionDone}
      onAction={onAction}
      message={linkedHashes(messageText, walletConfig.chain)}
      // Everything the conversion costs, the same sum as NervDAO's Fee: what the order gives
      // up to a bot plus the network fee.
      fee={
        isValid
          ? `${ccc.fixedPointToString(preview.conversionFee + preview.plannedFee)} CKB`
          : "..."
      }
      maturity={maturity}
    />
  );
}

/**
 * The "Ready:" value: when everything is collectable, the previewed conversion and what is
 * already converting alike, so the latest of their dates. The positions date what is
 * converting when the preview has nothing to sign, so it shows whenever something is.
 * Counted from the clock: the SDK keeps the chain's time to itself, and its dates are
 * unix milliseconds.
 */
function maturityLabel(preview: TxInfo | undefined, state: L1StateType): string {
  const now = BigInt(Date.now());
  const converting = ccc.numMax(0n, ...state.positions.map(({ readyAt }) => readyAt));
  if (preview?.ok === true) {
    return timeUntilMaturity(ccc.numMax(preview.estimatedMaturity, converting), now);
  }
  return preview !== undefined && state.hasConverting
    ? timeUntilMaturity(converting, now)
    : "...";
}

/** The preview builder for the settled draft; the query parks while any part is missing. */
function previewBuilder(
  l1State: L1StateType | undefined,
  isCkb2Udt: boolean,
  amount: bigint | undefined,
): (() => Promise<TxInfo>) | undefined {
  if (l1State === undefined || amount === undefined) {
    return undefined;
  }
  return async () => l1State.txBuilder(isCkb2Udt, amount);
}

/**
 * The status with each transaction hash linked to the explorer. Only a final outcome names
 * its hash, so any hash in the status is one to check there.
 */
function linkedHashes(status: string, chain: WalletConfig["chain"]): ReactNode {
  const parts = status.split(/(0x[\da-f]{64})/u);
  return parts.length === 1
    ? status
    : parts.map((part, index) =>
        index % 2 === 0 ? (
          part
        ) : (
          <a
            key={part}
            href={explorerUrl(chain, `transaction/${part}`)}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-ickb-action hover:opacity-80"
          >
            {part} {"↗\u{FE0E}"}
          </a>
        ),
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
          ? failureMessage("Unable to load iCKB data")
          : "Loading iCKB data..."
      }
      fee="..."
      maturity="..."
    />
  );
}
