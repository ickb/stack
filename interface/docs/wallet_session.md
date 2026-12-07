# Wallet session

## The chain

The connector owns the selected client, and the gate labels the chain from its address prefix: `ckb` is mainnet, anything else testnet. Two controls set that client:

- before a wallet connects, the Mainnet/Testnet tabs of the landing page, through `setClient`;
- once connected, the network list of the wallet modal (the connector select-client event).

The tabs exist because CCC connector 2.4.1 shows its network list only after a wallet connects. Relying on that list alone left a landing page with no way to reach Testnet, so the tabs, removed once for that list, came back. Both controls replace the connector's client, so they can't disagree. A separate draft chain held by the tabs would undo the network choice of the user when the connector drops its signer during a switch.

The app saves the chain of the client under `ickb-selected-chain` in `localStorage`, so a reload lands on the last network; a first visit lands on mainnet.

The app creates one client per chain on the CCC public endpoints. On testnet, a faucet link always shows under CKB, except where CKB Max takes its place ([Max](balances.md#max)).

## Node answers and the clock

The SDK verifies what it reads through those endpoints. It prices at the parent of the tip, bounded by the thirty minutes of the wallet policy ([node trust](../../sdk/docs/node_trust.md#the-tip-parent)). So a browser clock more than thirty minutes fast fails the account state read. Every transaction fails with it until the clock is corrected.

The quote shown before a wallet connects reads the tip directly, unverified. It's display only: every transaction is priced from the verified state read.

## Signers

The connector offers every CCC signer, with install links for wallets the browser lacks. CCC signs CKB transactions:

- from EVM wallets, through Omnilock in EVM mode or PW-Lock;
- from BTC wallets, through Omnilock in BTC mode;
- from Nostr, through the Nostr lock.

The account reads every lock the signer reports. A filter that kept only CKB signers hid MetaMask, OKX, UniSat, Xverse and Nostr, so it was removed. The gate still waits while the client of the signer is on another chain.

The automated tests exercise only CKB signers. An EVM or BTC wallet is checked by hand with a real wallet.

## Address and locks

`WalletConfigGate` reads the recommended address once per signer, through a query keyed by the chain, the client and the signer object. The read never goes stale, so neither tab focus nor the network coming back reads it again: tab-focus refetches used to replace script objects, which remounted the action view during signing. A failed read isn't retried on its own; the Retry action reads again. A read that lands after the signer changed fills only its own signer's entry, never the screen, and with no cache time an entry goes once nothing shows it, so a disconnect and reconnect read again.

The locks of the account aren't part of it: `readState` asks the signer for them on every state read, so the next refresh scans an address the wallet adds. A new recommended address still relies on the connector replacing the signer. A wallet that doesn't report it needs a reload.

## The attempt

The wallet session, not the action view, runs an attempt and holds what it shows: its phase, message, failure and frozen preview. A remount of the action view neither stops a commit nor loses its status. A page reload drops the attempt, and the next one rebuilds from committed cells. A commit can still outlive its session: a wallet that switches account replaces the signer, which ends the session, while the commit runs to its last step unseen. That's accepted as rare, since the app's own wallet button is disabled while an attempt holds the draft.
