import type { JSX } from "react";
import { buttonClass, type RootConfig, type WalletConfig } from "../shared/utils.ts";

export function Dashboard({
  walletConfig,
  walletName,
  openWallet,
  disabled = false,
}: Readonly<{
  walletConfig: WalletConfig;
  walletName: string;
  openWallet: () => unknown;
  disabled?: boolean;
}>): JSX.Element {
  const { chain, address } = walletConfig;
  return (
    <HeaderGrid>
      <WalletButton {...{ walletName, chain, openWallet, disabled }} />
      <AddressLink {...{ address, chain }} />
    </HeaderGrid>
  );
}

/** The wallet's address, shortened, linking to it in the explorer. */
function AddressLink({
  address,
  chain,
}: Readonly<{ address: string; chain: RootConfig["chain"] }>): JSX.Element {
  const href = `https://${chain !== "mainnet" ? "testnet." : ""}explorer.nervos.org/address/${address}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="max-w-full min-w-0 overflow-hidden rounded text-center font-medium text-ellipsis whitespace-nowrap text-ickb-action hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action"
      title={address}
    >
      {/* U+FE0E asks for the arrow's text glyph: without it Linux fell back to a colour emoji tile. */}
      {shortAddress(address)} {"↗\u{FE0E}"}
    </a>
  );
}

/** Both ends of an address with the middle elided; a short one stays intact. */
function shortAddress(address: string): string {
  if (address.length <= 21) {
    return address;
  }
  return `${address.slice(0, 10)}...${address.slice(-8)}`;
}

/**
 * Before a wallet connects: the tabs that choose the network. The connector lists networks
 * only once a wallet is connected, so without them Testnet would be out of reach here.
 */
export function DisconnectedDashboard({
  chain,
  selectChain,
}: Readonly<{
  chain: RootConfig["chain"];
  selectChain: (chain: RootConfig["chain"]) => void;
}>): JSX.Element {
  return (
    <HeaderGrid>
      <span className="w-full min-[34rem]:col-span-2">
        <NetworkTabs {...{ chain, selectChain }} />
      </span>
    </HeaderGrid>
  );
}

export function PendingDashboard({
  chain,
  walletName,
  openWallet,
}: Readonly<{
  chain: RootConfig["chain"];
  walletName: string;
  openWallet: () => unknown;
}>): JSX.Element {
  return (
    <HeaderGrid>
      <WalletButton {...{ walletName, chain, openWallet }} />
      <span className="text-center text-ickb-muted">Loading address</span>
    </HeaderGrid>
  );
}

function WalletButton({
  walletName,
  chain,
  openWallet,
  disabled,
}: Readonly<{
  walletName: string;
  chain: RootConfig["chain"];
  openWallet: () => unknown;
  disabled?: boolean;
}>): JSX.Element {
  const label = `${walletName} on ${networkName(chain)}`;
  return (
    <span className="flex w-full max-w-full min-w-0 items-center justify-center gap-x-2 text-center">
      <button
        className="block max-w-full min-w-0 cursor-pointer overflow-hidden rounded text-center font-medium text-ellipsis whitespace-nowrap text-ickb-action hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action"
        onClick={() => {
          openWallet();
        }}
        disabled={disabled}
        title={label}
      >
        {label}
      </button>
    </span>
  );
}

function HeaderGrid({ children }: Readonly<{ children: React.ReactNode }>): JSX.Element {
  return (
    <div className="grid grid-cols-1 items-center justify-items-center gap-5 text-center text-sm min-[34rem]:grid-cols-2 sm:text-base">
      {children}
    </div>
  );
}

function NetworkTabs({
  chain,
  selectChain,
}: Readonly<{
  chain: RootConfig["chain"];
  selectChain: (chain: RootConfig["chain"]) => void;
}>): JSX.Element {
  return (
    <div className="grid w-full grid-cols-2 gap-2">
      <button
        className={networkButtonClass(chain === "mainnet")}
        aria-pressed={chain === "mainnet"}
        onClick={() => {
          selectChain("mainnet");
        }}
      >
        Mainnet
      </button>
      <button
        className={networkButtonClass(chain === "testnet")}
        aria-pressed={chain === "testnet"}
        onClick={() => {
          selectChain("testnet");
        }}
      >
        Testnet
      </button>
    </div>
  );
}

function networkButtonClass(isSelected: boolean): string {
  const baseClass = `${buttonClass} px-2`;
  return isSelected
    ? `${baseClass} bg-ickb-action/15 hover:bg-ickb-action/20 active:bg-ickb-action/25`
    : `${baseClass} border-ickb-border text-ickb-muted opacity-80 hover:border-ickb-action hover:bg-transparent hover:text-ickb-action`;
}

function networkName(chain: RootConfig["chain"]): string {
  return chain === "mainnet" ? "Mainnet" : "Testnet";
}
