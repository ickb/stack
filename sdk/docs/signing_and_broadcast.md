# Signing and Broadcast

`commitTransaction(signer, built)` signs locally, checks the result, sends it, then watches it to its outcome, one step per `next()` ([confirmation](confirmation.md)). Nothing goes out unless every check passes. It shares the client cache with the sends of the app, which is the one part an integrator acts on.

## The client cache

An app that integrates the SDK also sends through CCC. CCC marks a sent transaction in the client cache: its inputs unusable, its outputs offered. The state read lists only committed cells, so without those marks a conversion and an app send could pick the same cells in the seconds before one commits. The SDK uses the same marks both ways:

- **The build:** `buildConversionTransaction` returns `inputs-pending` when the cache marks an input of the completed transaction unusable. Build again once that send commits. The state, the balances and Max stay as they are. The check runs at build only, so a send through the same client between build and commit, such as one made while a wallet popup is open, can spend the same cells: the two conflict at the node, and the conversion can end `rejected` with the node's reason. An app that shares the client serializes its sends. A second check at commit wouldn't close the gap, since it would still check before sending, and the bot commits over its own marked inputs on purpose: a rebuild over its pending send is its fee bump.
- **The commit:** `commitTransaction` marks its transaction once a node answer holds it, as CCC `sendTransaction` does.
- **A rejection:** a `rejected` end clears the whole cache, since CCC has no call that takes back the marks of one send ([ccc#378](https://github.com/ckb-devrel/ccc/issues/378)). Otherwise its inputs would refuse every build until a reload.

A conversion spends every liquid cell of the wallet, so an app send made while it's pending builds on its change. When the conversion is rejected, that send fails with it. Other sends pending at that moment lose their marks. To keep them, mark them again after a clear, from the signed bytes:

```ts
import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

// Your own sends still pending; delete each once it commits or the node drops it.
const pending = new Map<ccc.Hex, ccc.Transaction>();

/** Puts the marks of your pending sends back after the SDK clears the cache. */
class RemarkingCache extends ccc.ClientCacheMemory {
  public override async clear(): Promise<void> {
    await super.clear();
    await this.markTransactions(...pending.values());
  }
}

export const client = ccc.ClientPublicTestnet.open({
  cache: new RemarkingCache(...ickb.CACHE_SIZES),
}).value;

export async function send(signer: ccc.Signer, tx: ccc.Transaction): Promise<ccc.Hex> {
  // The signed bytes: preparing can add cell deps, which changes the hash and the outputs.
  const signed = await signer.signTransaction(tx);
  const txHash = await signer.client.sendTransaction(signed);
  pending.set(txHash, signed);
  return txHash;
}
```

The cache is trusted only to refuse a build. It never values a cell or adds one, so in the SDK a wrong mark costs a refused build, nothing more.

Some marks stay until a reload, as they already do after a dropped CCC send. Until then every build over those cells returns `inputs-pending`. Two cases are known:

- an app send that the node drops, since CCC never unmarks it;
- a conversion dropped after the app stopped watching its commit, so no `rejected` step clears it.

Chaining a conversion on another still pending is out of scope: receipts and deposits are valued at the header of the block that created them, which a pending transaction doesn't have yet.

## Before the send

Pass the build result whole, or a spread copy: it carries the deadline of its withdrawal requests ([pass it back whole](state_read.md#pass-it-back-whole)). The status reads need a JSON-RPC client, so a client without one throws before the wallet asks.

Before the send, a commit can end in one of two steps a caller has its own next step for:

- **`not-signed`:** the wallet declined or failed to sign, its rejection the `cause`. It carries the hash of the prepared transaction, which only names it: nothing was sent.
- **`expired`:** the tip has reached the send deadline of a withdrawal. CKB has no transaction expiry, and a request committed after its claim can lock the deposit for another cycle. Build again.

Any failed check throws: it's a defect, a node or signer answer that can't be trusted. The checks:

- **Inputs:** each input is read from its creating transaction, checked against its hash. The default lock signs an input by its out point only, so a node understating a cell would otherwise turn the difference into fee or a burn.
- **The body:** the signed transaction keeps the same ordered inputs, outputs and data. Witnesses and deps belong to the signer.
- **The fee:** measured from verified values, it must not exceed the `networkFee` completion planned. Each withdrawal is valued at headers the transaction names, and the node must prove which block committed each request. So a node naming another real block can't move value to the miner.

## After the send

The local hash names the transaction, whatever the node answers: the signature binds the bytes, so a node can only accept this exact transaction. The `sent` step carries it right after the first broadcast. When the node gives no clear answer, `sent` also carries that failure as `cause`, then the commit watches the hash and sends the same bytes again while the node doesn't know them.

The tip read for the deadline isn't a header dep, so a node can show a tip from before the deadline, within its age bound, and let an expired plan through. The cost is a cycle of waiting, not CKB, which is accepted.
