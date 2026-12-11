# Signing and Broadcast

`commitTransaction(signer, built)` signs locally, checks the result, sends it, then watches it to its outcome, one step per `next()` ([confirmation](confirmation.md)). Nothing goes out unless every check passes. It shares the client cache with the sends of the app, which is the one part an integrator acts on.

## The client cache

An app that integrates the SDK also sends through CCC. CCC marks a sent transaction in the client cache: its inputs unusable, its outputs offered. The state read lists only committed cells, so without those marks a conversion and an app send could pick the same cells in the seconds before one commits. The SDK uses the same marks both ways:

- **The build:** `buildConversionTransaction` returns `inputs-pending` when the cache marks an input of the completed transaction unusable. Build again once that send commits. The state, the balances and Max stay as they are.
- **Before signing:** `commitTransaction` checks the inputs again right before the wallet prompt, for every build. It ends `inputs-pending` there. So a send made through the same client while the app sat on a preview costs no signature the node would refuse.
- **The commit:** `commitTransaction` marks its transaction once a node answer holds it, as CCC `sendTransaction` does.
- **A rejection:** a `rejected` end clears the whole cache, since CCC has no call that takes back the marks of one send ([ccc#378](https://github.com/ckb-devrel/ccc/issues/378)). Otherwise its inputs would refuse every build until a reload.

The check before signing assumes one wallet prompt at a time: a send signed while the prompt of the conversion is open can still spend the same cells. The conversion then ends `rejected` with the reason the node gives.

A caller that rebuilds over its own pending send on purpose uses a cache that keeps no marks, as the bot does for its fee bump ([the warm cache](../node/docs/loop.md#the-warm-cache)). Rejected: exempting such a caller by a flag carried on the build result, a hidden second meaning on the result.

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

A third known case, found live in NervDAO, fails app sends rather than builds. An output the SDK marked as offered, as `markTransactions` does after an accepted send, then spent from another tab or device stays offered by CCC's memory cache until a reload. An app send that completes its inputs through that cache then fails with `ErrorClientResolveUnknown`. On that error, clear the client cache (`signer.client.cache.clear()`), as the SDK does after a rejection. iCKB builds are unaffected: they read their inputs from uncached scans.

Chaining a conversion on another still pending is out of scope: receipts and deposits are valued at the header of the block that created them, which a pending transaction doesn't have yet.

## Before the send

Pass the build result whole, or a spread copy: it carries the deadline of its withdrawal requests ([pass it back whole](state_read.md#pass-it-back-whole)). The status reads need a JSON-RPC client, so a client without one throws before the wallet asks.

Before the send, a commit can end in one of three steps a caller has its own next step for:

- **`inputs-pending`:** a send through the same client spent an input since the build ([the client cache](#the-client-cache)). It carries the hash of the prepared transaction; nothing was signed. Build again once that send settles.
- **`not-signed`:** the wallet declined or failed to sign, its rejection the `cause`. It carries the hash of the prepared transaction, which only names it: nothing was sent.
- **`expired`:** the tip has reached the send deadline of a withdrawal. CKB has no transaction expiry. A request committed after its claim can lock the deposit for another cycle. Build again.

The deadline is checked after signing only, so an app keeps its build current, as the [iCKB DApp](../../interface/README.md) does by reading the state again and rebuilding when the user clicks; a build older than its deadline costs a signature.

Rejected:

- **A tip read before the prompt:** a node can invent a fresh-looking tip. The check after signing already reads the same one.
- **A deadline estimated on the local clock:** an epoch-to-time guess and a new state field for a case a current build never meets.

Any failed check throws: it's a defect, a node or signer answer that can't be trusted. The checks:

- **Inputs:** each input is read from its creating transaction, checked against its hash. The default lock signs an input by its out point only, so a node understating a cell would otherwise turn the difference into fee or a burn.
- **The body:** the signed transaction keeps the same ordered inputs, outputs and data. Witnesses and deps belong to the signer.
- **The fee:** measured from verified values, it must not exceed the `networkFee` completion planned. Each withdrawal is valued at headers the transaction names. The node must prove which block committed each request. So a node naming another real block can't move value to the miner.

## After the send

The local hash names the transaction, whatever the node answers: the signature binds the bytes, so a node can only accept this exact transaction. The `sent` step carries it right after the first broadcast. When the node gives no clear answer, `sent` also carries that failure as `cause`, then the commit watches the hash and sends the same bytes again while the node doesn't know them. A `sent` cause can also be a refusal: those bytes aren't sent again, and the next step ends `rejected` unless a node holds the transaction.

The tip read for the deadline isn't a header dep, so a node can show a tip from before the deadline, within its age bound. An expired plan then gets through. The cost is a cycle of waiting, not CKB, which is accepted.
