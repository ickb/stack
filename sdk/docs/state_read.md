# Reading the State

`readState(signer)` is the one read an app makes: the account, the iCKB pool and the order book, all at once. Its public fields are plain values ([the projection](projection.md)). The rest rides along for the build, so a state goes back to the SDK whole.

## The read

Each call asks the signer for its locks again, the recommended one first, so the next read scans an address the wallet adds. It keeps every lock but the [anyone-can-pay ones](#anyone-can-pay-addresses). The read is priced at the parent of the tip ([node trust](node_trust.md#the-tip-parent)).

- **Complete:** there's no scan budget or page-size option. A large account or book costs a slower read, never a partial one.
- **JSON-RPC only:** the SDK reads the raw indexer answer, since the typed CCC scan drops the block of each cell. So it needs a JSON-RPC client, as the status reads and the send proofs do. The CCC connector forwards the requestor.
- **Dual-ratio orders:** valid on chain, but nothing in the stack places one. So the read drops them: they aren't matched, estimated, shown or collected here.

## Several orders of one master

Anyone can create a cell under the order lock naming any master, since an output lock doesn't run. So a master can have several live orders. Every one its genuine mint origin validates is an order of that master and of its owner. The order script spends at most one order per master in a transaction, so a master is [melted with one of them](https://github.com/ickb/contracts/blob/567e95c96883b3daa69ba6ad41f89b4df4f1cd46/scripts/contracts/limit_order/src/entry.rs#L48-L79) and an order is filled alone. The read keeps the one with the most progress, then the most total value, then the lowest out point: those that tie are worth the same, so any one serves. Collecting it leaves the others where they are: with the master gone, nothing can melt them.

Rejected: dropping the master when two tie. Anyone could hide the order of an owner that way, from its position, balances, collection and the fills of the bot, by paying a cell of equal value under that master.

## Anyone-can-pay addresses

The account drops every anyone-can-pay address the signer reports, for every signer: a lock whose code hash and hash type are those of the known anyone-can-pay script of the client, whatever its args. The recommended lock stays even so, since it receives every output. History reads the same locks.

The key signer of CCC 1.24 (`SignerCkbPublicKey`, under `SignerCkbPrivateKey`) reports, besides its own lock, up to ten anyone-can-pay locks found by args prefix: any whose args start with its key hash, of any length ([ccc#659](https://github.com/ckb-devrel/ccc/issues/659); [ccc#661](https://github.com/ckb-devrel/ccc/issues/661) reports the same prefix match in other CCC scans).

The anyone-can-pay script refuses args over 22 bytes. So anyone can create a cell of about 64 CKB under such a lock, the key hash plus a few bytes. The read would take it as a plain cell of the account. The completion spends every cell offered, so every build and every bot turn would fail at the node.

In CCC 1.24 only the key signer adds such addresses; the other signers report fixed derived ones. So this guards the bot, the generator and backends that sign with a key.

Rejected:

- **Dropping only args over 22 bytes:** copies the rule of the script into the SDK; CCC owns it.
- **Reading only the recommended address of every wallet:** would hide iCKB on the other legitimate addresses of a wallet.
- **A key signer subclass for the bot and the generator:** leaves SDK integrators signing with a key exposed.
- **A local patch of CCC:** doesn't ship with the published SDK ([dependency policy](../../pnpm-workspace.yaml)).

Accepted: iCKB and CKB on a valid anyone-can-pay address of a wallet aren't seen. The SDK never sends there, since every output it makes goes to the recommended lock.

## Block rewards

The account leaves a block reward out until it matures. A reward is an output of the first transaction of its block. Consensus refuses it as an input until the epoch of the tip reaches the epoch of its block plus four, about 16 hours ([`CELLBASE_MATURITY`](https://github.com/nervosnetwork/ckb/blob/bcb6eee06a9458578aa34a5c65df0c79894264ac/spec/src/consensus.rs#L49-L53), [`MaturityVerifier`](https://github.com/nervosnetwork/ckb/blob/bcb6eee06a9458578aa34a5c65df0c79894264ac/verification/src/transaction_verifier.rs#L432-L444)). Whoever mines a block names the lock of its reward, so an outside miner can pay a reward to any address, the bot included. Completion spends every cell the state offers ([every transaction tidies up](transaction_completion.md#every-transaction-tidies-up)), so an immature reward would get every build and every bot turn refused until it matured, longer than the [bot loop](../node/docs/loop.md) accepts a stall.

Only plain cells are checked, since a reward carries no type or data. The read takes the block header of each reward through the verified client and compares at the tip parent, which can only trail the epoch the node checks. The transaction index and the block are claims of the node: a lie hides a reward, or lets an immature one reach a build the node refuses, as a node that omits a cell or refuses a send already can.

Rejected: leaving the refusal to the node, which assumed only the operator mines to the bot.

Accepted: a reward counts nowhere, the balance included, until it matures.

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

`state.poolCkb` is the CKB the pool deposits hold, compensation included: apps show it as the TVL. `state.apyPercent` is the nominal yearly DAO rate, not compounded. It's one block of growth of the DAO accumulated rate, from the parent to the tip, scaled to a year of blocks:

```text
(ar_tip - ar_parent) / ar_parent * epoch_length × 6 × 365 × 100
```

Both are for display ([node trust](node_trust.md#what-stays-display-only)).
