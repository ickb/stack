# Reading the State

`readState(signer)` is the one read an app makes: the account, the iCKB pool and the order book, all at once. Its public fields are plain values ([the projection](projection.md)). The rest rides along for the build, so a state goes back to the SDK whole.

## The read

Each call asks the signer for its locks again, the recommended one first, so the next read scans an address the wallet adds. It keeps every lock but the [anyone-can-pay ones](#anyone-can-pay-addresses). The read is priced at the parent of the tip ([node trust](node_trust.md#the-tip-parent)).

- **Complete:** there's no scan budget or page-size option. A large account or book costs a slower read, never a partial one.
- **JSON-RPC only:** the SDK reads the raw indexer answer, since the typed CCC scan drops the block of each cell. So it needs a JSON-RPC client, as the status reads and the send proofs do. The CCC connector forwards the requestor.
- **Dual-ratio orders:** valid on chain, but nothing in the stack places one. So the read drops them: they aren't matched, estimated, shown or collected here.

## Anyone-can-pay addresses

The account drops every anyone-can-pay address the signer reports, for every signer: a lock whose code hash and hash type are those of the client's known anyone-can-pay script, whatever its args. The recommended lock stays even so, since it receives every output. History reads the same locks.

CCC 1.24's key signer (`SignerCkbPublicKey`, under `SignerCkbPrivateKey`) reports, besides its own lock, up to ten anyone-can-pay locks found by args prefix: any whose args start with its key hash, of any length ([ccc#659](https://github.com/ckb-devrel/ccc/issues/659); [ccc#661](https://github.com/ckb-devrel/ccc/issues/661) reports the same prefix match in other CCC scans). The anyone-can-pay script refuses args over 22 bytes. So anyone can create a cell of about 64 CKB under such a lock, the key's hash plus a few bytes. The read would take it as a plain cell of the account, the completion spends every cell offered, and every build and every bot turn would fail at the node. In CCC 1.24 only the key signer adds such addresses; the other signers report fixed derived ones. So this guards the bot, the generator and backends that sign with a key.

Rejected:

- **Dropping only args over 22 bytes:** copies the script's rule into the SDK; CCC owns it.
- **Reading only the recommended address of every wallet:** would hide iCKB on the other legitimate addresses of a wallet.
- **A key signer subclass for the bot and the generator:** leaves SDK integrators signing with a key exposed.
- **A local patch of CCC:** doesn't ship with the published SDK ([dependency policy](../../pnpm-workspace.yaml)).

Accepted: iCKB and CKB on a valid anyone-can-pay address of a wallet aren't seen. The SDK never sends there, since every output it makes goes to the recommended lock.

## Pass it back whole

Everything the build needs beyond the public fields sits under a key only the SDK can name. A spread copy keeps it, as `{ ...state, extra }` or a React state update makes. A deep copy drops it: JSON, `structuredClone` or a worker message. A state without it throws "state missing" at the build:

```ts
import type { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function collectWithLabel(signer: ccc.Signer): Promise<void> {
  const state = await ickb.readState(signer);
  // A spread keeps what the SDK reads; structuredClone, JSON or a worker message drop it.
  const shown = { ...state, label: "My account" };
  const built = await ickb.buildConversionTransaction(signer, shown, "ckb-to-ickb", 0n);
  console.log(shown.label, built.ok ? built.conversionKind : built.reason);
}
```

A build result works the same: `commitTransaction` throws "build result missing" for a deep copy. Query libraries that rebuild plain objects from their string keys, such as TanStack Query, keep both whole.

## Slow signers

A wallet must send a direct withdrawal before its claim gets too close: as little as thirty minutes after the build. So a signer slower than that, such as a multisig collecting signatures over hours, can see a direct iCKB-to-CKB conversion end `expired`, again after each rebuild. `readState` takes no policy for such custodians yet. Reopen when one asks.

## Pool and APY

`state.poolCkb` is the CKB the pool deposits hold, interest included: apps show it as the TVL. `state.apyPercent` is the nominal yearly DAO rate, not compounded. It's one block of growth of the DAO accumulated rate, from the parent to the tip, scaled to a year of blocks:

```text
(ar_tip - ar_parent) / ar_parent × epoch_length × 6 × 365 × 100
```

Both are for display ([node trust](node_trust.md#what-stays-display-only)).
