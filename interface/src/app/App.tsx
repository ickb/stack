import type { ickb } from "@ickb/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type JSX } from "react";
import Action from "../action/Action.tsx";
import { transact, type AttemptState } from "../action/actionTransaction.ts";
import RateChart from "../chart/RateChart.tsx";
import { parseAmountInput, type WalletConfig } from "../shared/utils.ts";
import { Dashboard } from "../view/Dashboard.tsx";
import Form from "../view/Form.tsx";
import { WalletPage } from "../view/WalletPage.tsx";
import { l1StateOptions, type QuoteState } from "./queries.ts";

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
  const queryClient = useQueryClient();
  const amountInput = parseAmountInput(text);
  const draftOf = (draftText: string): string =>
    `${String(isCkb2Udt)}:${String(parseAmountInput(draftText).amount)}`;
  const draft = draftOf(text);
  // The attempt lives with the wallet session, not with the action view: a remount of the
  // view neither stops a commit nor loses what it shows. `draft` is the draft its outcome
  // belongs to.
  const [attempt, setAttempt] = useState<AttemptState & { draft: string }>({
    draft,
    phase: "idle",
    // Shown only while an attempt prepares or holds a preview, and each attempt sets it first.
    // Stryker disable next-line StringLiteral: see above.
    message: "",
    failure: "",
    confirmation: "",
    frozenPreview: undefined,
  });
  // The last attempt's failure or confirmation, kept until the next attempt or an edit of
  // the draft: React's pattern for state that depends on a prop, so a stale "enter a larger
  // amount" never advises on a draft the user has already changed. Keyed to the sampled
  // state instead, a rejection vanished at the next poll.
  if (attempt.draft !== draft) {
    setAttempt({ ...attempt, draft, failure: "", confirmation: "" });
  }
  const update = (patch: Partial<AttemptState>): void => {
    setAttempt((current) => ({ ...current, ...patch }));
  };
  // The draft and the account read hold still from the click to the commit's last step.
  const isFrozen = attempt.phase !== "idle";
  const l1StateQuery = useQuery(l1StateOptions(walletConfig, isFrozen));
  const formReset = (confirmation: string): void => {
    setText("");
    // Kept for the draft as the reset leaves it.
    setAttempt((current) => ({
      ...current,
      draft: draftOf(""),
      failure: "",
      confirmation,
    }));
  };
  const l1State = l1StateQuery.data;
  const refreshState = async (): Promise<ickb.State | undefined> => {
    // Without throwOnError the refetch resolves with the query's error, which the query
    // cache logs, beside the last good data: only a refetch without an error is fresh.
    const result = await l1StateQuery.refetch();
    return result.error === null ? result.data : undefined;
  };

  return (
    <WalletPage
      header={
        <Dashboard {...{ walletConfig, walletName, openWallet }} disabled={isFrozen} />
      }
      form={
        <Form
          {...{ isCkb2Udt, setIsCkb2Udt, text, setText, isFrozen }}
          // The wallet's own sampled ratio quotes the form once the account state is in.
          exchangeRatio={l1State?.exchangeRatio ?? quoteState?.exchangeRatio}
          state={l1State}
          chain={walletConfig.chain}
        />
      }
      action={
        <Action
          isCkb2Udt={isCkb2Udt}
          amount={amountInput.amount}
          amountError={amountInput.error}
          walletConfig={walletConfig}
          attempt={attempt}
          onAction={() => {
            const { amount } = amountInput;
            if (amount === undefined) {
              return;
            }
            // A read or build in flight at the click must not land during the attempt: the
            // wallet's chain and address prefix both the account and the preview keys, and a
            // cancel reverts each to its last data.
            void queryClient.cancelQueries({
              queryKey: [walletConfig.chain, walletConfig.address],
            });
            void transact({
              refreshState,
              isCkb2Udt,
              amount,
              update,
              formReset,
              walletConfig,
            });
          }}
          l1State={l1State}
          stateUpdatedAt={l1StateQuery.dataUpdatedAt}
          isStateFetching={l1StateQuery.isFetching}
          stateError={l1StateQuery.error}
          retryState={() => {
            void l1StateQuery.refetch();
          }}
        />
      }
      chart={
        <RateChart
          chain={walletConfig.chain}
          isCkb2Udt={isCkb2Udt}
          amount={amountInput.amount ?? 0n}
        />
      }
    />
  );
}
