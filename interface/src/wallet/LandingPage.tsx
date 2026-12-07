import type { ccc } from "@ckb-ccc/ccc";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, useState, type JSX } from "react";
import { ActionLayout } from "../action/ActionLayout.tsx";
import { lendClient, savedConnectionRestoreMs } from "../app/interfaceConfig.ts";
import type { QuoteState } from "../app/queries.ts";
import type { RootConfig } from "../shared/utils.ts";
import { DisconnectedDashboard } from "../view/Dashboard.tsx";
import { QuotePage } from "../view/QuotePage.tsx";
import { hasSavedCccConnection } from "./cccConnection.ts";

export function LandingPage({
  open,
  setClient,
  rootConfig,
  isCkb2Udt,
  setIsCkb2Udt,
  text,
  setText,
  quoteStateQuery,
}: Readonly<{
  open: () => unknown;
  setClient: (client: ccc.Owner<ccc.Client>) => unknown;
  rootConfig: RootConfig;
  isCkb2Udt: boolean;
  setIsCkb2Udt: (value: boolean) => void;
  text: string;
  setText: (value: string) => void;
  quoteStateQuery: Pick<UseQueryResult<QuoteState>, "data" | "isError">;
}>): JSX.Element {
  const pendingOpen = useRef<ReturnType<typeof globalThis.setTimeout> | undefined>(
    undefined,
  );
  const [isRestoring, setIsRestoring] = useState(false);
  const chain = rootConfig.chain;
  // Clearing no timer is a no-op, so neither clear checks for one.
  const clearPendingOpen = (): void => {
    globalThis.clearTimeout(pendingOpen.current);
    pendingOpen.current = undefined;
  };

  useEffect(
    (): (() => void) => () => {
      globalThis.clearTimeout(pendingOpen.current);
    },
    // Once, on unmount: a list that never changes, whatever it holds.
    // Stryker disable next-line ArrayDeclaration: see above.
    [],
  );

  const connect = (): void => {
    clearPendingOpen();
    if (!hasSavedCccConnection()) {
      setIsRestoring(false);
      open();
      return;
    }

    setIsRestoring(true);
    pendingOpen.current = globalThis.setTimeout(() => {
      setIsRestoring(false);
      open();
    }, savedConnectionRestoreMs);
  };
  // The CCC connector (2.4.1) shows its network list only after a wallet connects, so these
  // tabs are the only way to Testnet from the landing page. They replace the connector client,
  // as that list does: a draft chain of their own would undo the pick of the user when the
  // connector drops its signer during a switch.
  const selectChain = (nextChain: RootConfig["chain"]): void => {
    clearPendingOpen();
    setIsRestoring(false);
    setClient(lendClient(nextChain));
  };

  let liveStatus = "";
  if (quoteStateQuery.data === undefined) {
    liveStatus = quoteStateQuery.isError
      ? "Unable to load exchange rate. Retrying... "
      : "Loading exchange rate... ";
  }
  return (
    <QuotePage
      {...{ chain, isCkb2Udt, setIsCkb2Udt, text, setText }}
      quoteState={quoteStateQuery.data}
      header={<DisconnectedDashboard {...{ chain, selectChain }} />}
      action={
        <ActionLayout
          action={isRestoring ? "Restoring wallet" : "Connect wallet"}
          disabled={isRestoring}
          isDone={!isRestoring}
          onAction={connect}
          message={`${liveStatus}This is an estimate. Wallet balance, fee, and exact availability are checked after you connect.`}
          fee="..."
          maturity="..."
        />
      }
    />
  );
}
