import { useQuery } from "@tanstack/react-query";
import { useState, type JSX } from "react";
import {
  transact,
  type AttemptPhase,
  type RefreshedTransactionPreview,
} from "../action/actionTransaction.ts";
import { parseAmountInput, type WalletConfig } from "../shared/utils.ts";
import { WalletAppView } from "../view/WalletAppView.tsx";
import { l1StateOptions, type L1StateType, type QuoteState } from "./queries.ts";

export default function App({
  walletConfig,
  walletName,
  openWallet,
  isCkb2Udt,
  setIsCkb2Udt,
  text,
  setText,
  quoteState,
}: Readonly<{
  walletConfig: WalletConfig;
  walletName: string;
  openWallet: () => unknown;
  isCkb2Udt: boolean;
  setIsCkb2Udt: (value: boolean) => void;
  text: string;
  setText: (value: string) => void;
  quoteState?: QuoteState;
}>): JSX.Element {
  const amountInput = parseAmountInput(text);
  // The attempt lives with the wallet session, not with the action view: a remount of the
  // view neither stops a commit nor loses what it shows.
  const [phase, setPhase] = useState<AttemptPhase>("idle");
  // Shown only while an attempt prepares or holds a preview, and each attempt sets it first.
  // Stryker disable next-line StringLiteral: see above.
  const [message, setMessage] = useState("");
  const [frozenPreview, setFrozenPreview] = useState<RefreshedTransactionPreview>();
  // The last attempt's failure or confirmation, kept until the next attempt or an edit of
  // the draft: React's pattern for state that depends on a prop, so a stale "enter a larger
  // amount" never advises on a draft the user has already changed.
  const draftOf = (draftText: string): string =>
    `${String(isCkb2Udt)}:${String(parseAmountInput(draftText).amount)}`;
  const draft = draftOf(text);
  const noOutcome = { draft, failure: "", confirmation: "" };
  // Any first value is replaced, on the first render, by this draft's empty outcome.
  // Stryker disable next-line ObjectLiteral: see above.
  const [outcome, setOutcome] = useState(noOutcome);
  if (outcome.draft !== draft) {
    setOutcome(noOutcome);
  }
  // The draft and the account read hold still from the click to the commit's last step.
  const isFrozen = phase !== "idle";
  const l1StateQuery = useQuery<L1StateType>({
    ...l1StateOptions(walletConfig, isFrozen),
  });
  const formReset = (confirmation: string): void => {
    setText("");
    // Kept for the draft as the reset leaves it.
    setOutcome({ draft: draftOf(""), failure: "", confirmation });
  };
  const l1State = l1StateQuery.data;
  const refreshState = async (): Promise<L1StateType | undefined> => {
    // Without throwOnError the refetch resolves with the query's error, which the query
    // cache logs, beside the last good data: only a refetch without an error is fresh.
    const result = await l1StateQuery.refetch();
    return result.error === null ? result.data : undefined;
  };

  return (
    <WalletAppView
      {...{
        walletConfig,
        walletName,
        openWallet,
        isCkb2Udt,
        setIsCkb2Udt,
        text,
        setText,
        // The wallet's own sampled ratio quotes the form once the account state is in.
        exchangeRatio: l1State?.exchangeRatio ?? quoteState?.exchangeRatio,
        isFrozen,
        amount: amountInput.amount ?? 0n,
        l1State,
      }}
      actionParams={{
        isCkb2Udt,
        amount: amountInput.amount,
        amountError: amountInput.error,
        walletConfig,
        attempt: {
          phase,
          message,
          failure: outcome.failure,
          confirmation: outcome.confirmation,
          frozenPreview,
        },
        onAction: () => {
          const { amount } = amountInput;
          if (amount === undefined) {
            return;
          }
          void transact({
            refreshState,
            isCkb2Udt,
            amount,
            freezePreview: setFrozenPreview,
            setMessage,
            setFailure: (failure) => {
              setOutcome({ ...noOutcome, failure });
            },
            setPhase,
            formReset,
            walletConfig,
          });
        },
        l1State,
        isStateFetching: l1StateQuery.isFetching,
        stateError: l1StateQuery.error,
        retryState: () => {
          void l1StateQuery.refetch();
        },
      }}
    />
  );
}
