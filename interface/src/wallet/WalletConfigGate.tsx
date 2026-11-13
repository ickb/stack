import type { ccc } from "@ckb-ccc/ccc";

import { useEffect, useState, type JSX } from "react";
import { ActionLayout } from "../action/ActionLayout.tsx";
import { failureMessage } from "../action/actionStatus.ts";
import App from "../app/App.tsx";
import type { QuoteState } from "../app/queries.ts";
import { errorMessageOf, type RootConfig, type WalletConfig } from "../shared/utils.ts";
import { PendingDashboard } from "../view/Dashboard.tsx";
import { QuotePage } from "../view/QuotePage.tsx";

/** One read of the signer's address and locks, tagged with what it was read for. */
type WalletConfigRead = Readonly<
  { rootConfig: RootConfig; signer: ccc.Signer; attempt: number } & (
    { config: WalletConfig } | { error: unknown }
  )
>;

/**
 * Reads the signer-bound wallet config once per signer, then renders the connected app.
 *
 * @remarks A wallet that switches account while connected gets a new signer from the
 * connector. A disconnect unmounts this gate, so a reconnect reads again even when the
 * connector reuses the same signer object for another account. The signer is the only
 * freshness boundary within a mount; a background refetch would only remount the app
 * under the user.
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
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<WalletConfigRead>();
  useEffect(() => {
    const cancelled = new AbortController();
    const readOnce = async (): Promise<WalletConfigRead> => {
      try {
        return {
          rootConfig,
          signer,
          attempt,
          config: await readWalletConfig(rootConfig, signer),
        };
      } catch (error: unknown) {
        return { rootConfig, signer, attempt, error };
      }
    };
    void (async (): Promise<void> => {
      const result = await readOnce();
      if (!cancelled.signal.aborted) {
        setRead(result);
      }
    })();
    return (): void => {
      cancelled.abort();
    };
  }, [rootConfig, signer, attempt]);

  const current =
    read?.rootConfig === rootConfig && read.signer === signer && read.attempt === attempt
      ? read
      : undefined;
  if (current !== undefined && "config" in current) {
    return (
      <App
        {...{ walletName, openWallet, ...draft, quoteState }}
        walletConfig={current.config}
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
        current === undefined ? (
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
              // Any new count retries; the step is only the convention.
              // Stryker disable next-line ArithmeticOperator: see above.
              setAttempt((count) => count + 1);
            }}
            message={failureMessage(
              `Unable to connect to ${walletName}: ${errorMessageOf(current.error)}`,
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
  rootConfig: RootConfig,
  signer: ccc.Signer,
): Promise<WalletConfig> {
  if (!(await signer.isConnected())) {
    await signer.connect();
  }
  return {
    ...rootConfig,
    cccClient: signer.client,
    signer,
    address: (await signer.getRecommendedAddressObj()).toString(),
  };
}
