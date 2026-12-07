import type { ccc } from "@ckb-ccc/ccc";

import { useQuery } from "@tanstack/react-query";
import type { JSX } from "react";
import { ActionLayout } from "../action/ActionLayout.tsx";
import { failureMessage } from "../action/actionStatus.ts";
import App from "../app/App.tsx";
import { objectIdentityKey, type QuoteState } from "../app/queries.ts";
import { errorMessageOf, type RootConfig, type WalletConfig } from "../shared/utils.ts";
import { PendingDashboard } from "../view/Dashboard.tsx";
import { QuotePage } from "../view/QuotePage.tsx";

/**
 * Reads the signer-bound wallet config once per signer, then renders the connected app.
 *
 * @remarks A wallet that switches account while connected gets a new signer from the
 * connector, and so a new read. A disconnect unmounts this gate, and with no cache time
 * the read goes with it, so a reconnect reads again even when the connector reuses the same
 * signer object for another account. Within a mount the signer is the only freshness
 * boundary: the read never goes stale, since a background refetch would only remount the
 * app under the user, and a stale-only refetch on focus or reconnect then never fires.
 */
export default function WalletConfigGate({
  rootConfig,
  signer,
  walletName,
  openWallet,
  isCkb2Udt,
  setIsCkb2Udt,
  text,
  setText,
  quoteState,
}: Readonly<{
  rootConfig: RootConfig;
  signer: ccc.Signer;
  walletName: string;
  openWallet: () => unknown;
  isCkb2Udt: boolean;
  setIsCkb2Udt: (value: boolean) => void;
  text: string;
  setText: (value: string) => void;
  quoteState?: QuoteState;
}>): JSX.Element {
  const draft = { isCkb2Udt, setIsCkb2Udt, text, setText };
  const walletConfigQuery = useQuery({
    queryKey: [
      rootConfig.chain,
      objectIdentityKey(rootConfig.cccClient),
      objectIdentityKey(signer),
      // Any name apart from the other queries' keys works.
      // Stryker disable next-line StringLiteral: see above.
      "walletConfig",
    ],
    queryFn: async () => readWalletConfig(rootConfig.chain, signer),
    // A refetch on tab focus replaced the script objects, which remounted the action view
    // during signing.
    staleTime: Infinity,
    gcTime: 0,
    // A declined connection is the user's answer: Retry asks again.
    retry: false,
  });

  if (walletConfigQuery.data !== undefined) {
    return (
      <App
        {...{ walletName, openWallet, ...draft, quoteState }}
        walletConfig={walletConfigQuery.data}
      />
    );
  }
  return (
    <QuotePage
      {...draft}
      chain={rootConfig.chain}
      quoteState={quoteState}
      header={
        <PendingDashboard chain={rootConfig.chain} {...{ walletName, openWallet }} />
      }
      action={
        walletConfigQuery.error === null ? (
          <ActionLayout
            action="Connect wallet"
            disabled={true}
            isDone={false}
            message={`${walletName} may ask you to authorize this connection.`}
            fee="..."
            maturity="..."
          />
        ) : (
          <ActionLayout
            action="Retry wallet data"
            disabled={false}
            isDone={true}
            onAction={() => {
              void walletConfigQuery.refetch();
            }}
            message={failureMessage(
              `Unable to connect to ${walletName}: ${errorMessageOf(walletConfigQuery.error)}`,
            )}
            fee="..."
            maturity="..."
          />
        )
      }
    />
  );
}

async function readWalletConfig(
  chain: RootConfig["chain"],
  signer: ccc.Signer,
): Promise<WalletConfig> {
  if (!(await signer.isConnected())) {
    await signer.connect();
  }
  return {
    chain,
    signer,
    address: (await signer.getRecommendedAddressObj()).toString(),
  };
}
