# Wallet session

The CCC connector owns the wallet and the chain; the app follows them. The session, not the action view, runs each attempt, so a commit keeps going while the view remounts.

## The chain

The connector owns the selected client. The app labels the chain from its address prefix: `ckb` is mainnet, anything else testnet. Two controls set that client:

- before a wallet connects, the Mainnet/Testnet tabs of the landing page;
- once connected, the network list of the wallet modal.

Both controls replace the client of the connector, so they can't disagree. A reload lands on the last network; a first visit lands on mainnet.

The app creates one client per chain on the CCC public endpoints. On testnet, a faucet link always shows under CKB, except where CKB Max takes its place ([Max](balances.md#max)).

## Node answers and the clock

The SDK verifies what it reads through those endpoints, pricing at the parent of the tip within the time bound of the wallet policy ([node trust](../../sdk/docs/node_trust.md#the-tip-parent)). So a browser clock too far ahead fails the account state read. Every transaction fails with it until the clock is corrected.

The quote shown before a wallet connects reads the tip directly, unverified. It's display only: every transaction is priced from the verified state read.

## Signers

The connector offers every CCC signer, with install links for wallets the browser lacks. CCC signs CKB transactions:

- from EVM wallets, through Omnilock in EVM mode or PW-Lock;
- from BTC wallets, through Omnilock in BTC mode;
- from Nostr, through the Nostr lock.

The account reads every lock the signer reports but its [anyone-can-pay ones](../../sdk/docs/state_read.md#anyone-can-pay-addresses). The app still waits while the client of the signer is on another chain.

The automated tests exercise only CKB signers. An EVM or BTC wallet is checked by hand with a real wallet.

## Address and locks

The app reads the recommended address once per signer. The read never goes stale, so neither tab focus nor the network coming back reads it again. A failed read isn't retried on its own; the Retry action reads again. A read that lands after the signer changed fills only the entry of its own signer, never the screen. An entry goes once nothing shows it, so a disconnect and reconnect read again.

The locks of the account aren't part of it: `readState` asks the signer for them on every state read, so the next refresh scans an address the wallet adds. A new recommended address still relies on the connector replacing the signer. A wallet that doesn't report it needs a reload.

## The attempt

The attempt holds what it shows: its phase, message, failure and frozen preview. A remount of the action view neither stops a commit nor loses its status. A page reload drops the attempt; the next one rebuilds from committed cells. A commit can still outlive its session: a wallet that switches account replaces the signer, which ends the session, while the commit runs to its last step unseen. That's accepted as rare, since the wallet button in the app itself is disabled while an attempt holds the draft.
