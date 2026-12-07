import { Provider as CccProvider } from "@ckb-ccc/connector-react";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type JSX } from "react";
import { chainName } from "../shared/utils.ts";
import { savedSelectedChain } from "../wallet/cccConnection.ts";
import { WalletGate } from "../wallet/WalletGate.tsx";
import {
  appName,
  connectorStyle,
  mainnetClient,
  queryClient,
  testnetClient,
} from "./interfaceConfig.ts";
import appIcon from "/favicon.png?url";

export default function Interface(): JSX.Element {
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <CccProvider
          name={appName}
          icon={`https://ickb.org${appIcon}`}
          defaultClient={
            savedSelectedChain() === "mainnet" ? mainnetClient : testnetClient
          }
          clientOptions={[
            { name: chainName.mainnet, client: mainnetClient },
            { name: chainName.testnet, client: testnetClient },
          ]}
          connectorProps={{
            style: connectorStyle,
          }}
        >
          <WalletGate />
        </CccProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
