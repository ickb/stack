# Signing and Broadcast

`commitTransaction(signer, { tx, plannedFee })` signs locally, checks the result, sends it, then watches it to its outcome, one step per `next()` ([confirmation](confirmation.md)). It takes the build result whole, as `buildConversionTransaction` returns it or a spread copy, so passing it on can't drop the deadline the result carries under the SDK's own key. One without that key, such as a hand-built `{ tx, plannedFee }`, throws "build result missing" before the signer is asked: sent without it, a result that requests withdrawals would skip its deadline check unseen.

Nothing is sent unless every check below passes. Before the send a commit can end in one of two steps a caller has its own next step for, `not-signed` or `expired`; otherwise its first step is `sent`. A failed check throws: it's a defect, a node or signer answer that can't be trusted. The status reads need a JSON-RPC client, so a client without one throws before the wallet asks.

## Signing

The CCC `signTransaction` is `prepareTransaction` then `signOnlyTransaction`. The commit calls the two itself. Only a rejected `signOnlyTransaction` is an outcome: `not-signed`, with the rejection as `cause` (a user declining in the wallet, or the wallet failing to sign) and the hash of the prepared transaction. Preparing reads nodes and services for the signer, so its failure throws like any read that can't answer.

## Inputs

Every input is checked before signing. Its creating transaction is read, client cache first. It's accepted only when its hash is the one the `OutPoint` names, so the output at that index is the real cell. A planned cell that differs from it in capacity, lock, type or data is refused. An input without its cell attached is valued from that output.

Why: the default lock signs each input as its `OutPoint` only. Without this check, a node understating the capacity of a plain cell, or an iCKB amount, would turn the difference into fee or a burn. That transaction would pass every other check. The cost is one `get_transaction` per creating transaction not already cached.

## The body

The signed transaction must keep the same ordered inputs, outputs and outputs data. Witnesses, `cellDeps` and `headerDeps` belong to the signer.

The fee check values the verified inputs. It values the interest of each phase-2 DAO input at the deposit and request headers the transaction names in its deps. CCC values that interest from headers it reads again, which a node can answer with another real block. The chain reads the deps, so an input valued at a header outside them is refused. In a withdrawal of several requests, a node could still swap which named request header values which input: the [request header proof](request_header_proof.md) closes that.

## The fee

The chain fee must not go past `plannedFee`: the `tx.estimateFee(feeRate)` of completion, met exactly by the CCC fee completion. Completion computes it once then returns it beside the transaction, so no caller prices it again.

Why: completion valued phase-2 interest at whatever header the node named. A header that hashes right can still be one the chain doesn't use. A lower rate there shortens the change. Checking only the CCC maximum fee rate let that difference go to the miner, up to about 0.1 CKB per kB. Amounts are compared, not rates, so the signed size doesn't matter.

Re-pricing through a verified client was rejected. It reads the same node answer CCC read, so it only catches a node that changes its answer between two reads.

The check also replaces the CCC maximum fee rate, which `sendTransactionNoCache` skips. CCC caps the sampled rate at that maximum, so a fee planned from the state read is within it. A caller passing its own `maxFeeRate` replaces that ceiling on purpose. The sampled rate is a node statistic with no proof: the bot caps it with `BOT_MAX_FEE_RATE`. A wallet shows the fee before the user signs.

## The deadline

A withdrawal plan carries a send deadline, `broadcastBefore`: the earliest chosen claim, less the policy reserve. After signing and the fee check, one fresh tip read ends `expired` for a plan the tip has reached, without sending it. The step carries no epochs: the next step is a rebuild, which reads the tip again.

Why: CKB has no transaction expiry. A request committed after its claim can lock the deposit for another cycle.

That tip isn't a header dep, so a node can show a fresh tip from before the deadline. An expired plan then goes through. The cost is that extra cycle: time, not CKB, which is accepted. Checking the priced header plus the elapsed local time would close it, at the cost of estimating epochs from time.

## After the send

The local hash is the identity of the transaction, whatever the node answers. The [transaction hash](transaction_hash.md) explains it, [confirmation](confirmation.md) the steps after `sent`.

## The client cache

Apps that integrate the SDK also send through CCC. Its `sendTransaction` marks the sent transaction in the client cache: the inputs unusable, the outputs offered. Its input selection then skips the marked cells. The state read lists committed cells from the indexer, which knows nothing of a send still pending. So in the seconds before a send commits, a conversion and a CCC send could pick the same cells, and the node would refuse one of them. Worse, CCC offers its cached cells first, without checking they're live: a change cell CCC offered, then spent by an unmarked conversion, stays offered until a reload.

The SDK closes both sides itself, so every integrator gets it:

- **The build:** `buildConversionTransaction` returns `inputs-pending` when the signer's client cache marks any input of the completed transaction unusable. Build again once that send commits. It only reads the marks: the state, the balances and Max stay as they are.
- **The commit:** `commitTransaction` marks the signed transaction once, as `sendTransaction` would, at the first node answer that holds it: an accepted send, a duplicate naming its hash, a `pending` or `proposed` status, or `committed`. It marks nothing for `not-signed`, `expired` or `abandoned`, nor for a refused send until a later status shows the node holds it.
- **A rejection:** a `rejected` end after marking clears the whole cache before the step, since CCC has no call that takes back the marks of one send ([ccc#378](https://github.com/ckb-devrel/ccc/issues/378)). Its inputs would otherwise refuse every build until a reload. The cost: other sends pending at that moment lose their marks for their remaining seconds, and cached transaction bodies are fetched again. CCC keeps the headers.

A conversion spends every liquid cell of the wallet, so an app send made while it is pending builds on its change. If the conversion is rejected, that send fails with it, and the clear removes the marks of both. To keep marks of your own across a clear, re-apply them afterwards: a `ClientCacheMemory` subclass whose `clear()` re-marks your signed, still pending transactions is the simplest way. Re-mark the signed bytes, since preparing a transaction can add cell deps, which changes its hash and so its outputs.

The cache is trusted only to refuse a build. It never values a cell or adds one: the build spends the cells of the state read, and the send checks each of them against its creating transaction. In the SDK, a wrong mark costs a refused build, nothing more; in CCC's own input selection it costs more, as below.

Both cache calls come after the broadcast, where nothing throws. A mark or a clear that throws is dropped: the outcome exists on chain whatever the cache holds. A dropped mark leaves that send unprotected, as before this check; a dropped clear leaves the stale marks below. A mark counts as made once it's called, so one that failed partway is still cleared on a rejection.

The bot doesn't build through `buildConversionTransaction`: it calls `completeTransaction` directly, so the marks of its own sends never refuse its builds. A rebuild over its own stuck send is its intended fee bump, the node replacing it by fee (RBF). Keep it that way. The generator runs one process per turn, so its cache starts empty.

Accepted: marks the SDK can't see end stay until a reload. Until then every build over those cells returns `inputs-pending`, and CCC keeps offering the dropped send's outputs, its change included, to the app's own sends, which the node then refuses: what CCC already does after its own dropped sends. Two are known:

- an app's own CCC send that the node drops, since CCC never unmarks it ([ccc#378](https://github.com/ckb-devrel/ccc/issues/378));
- a conversion dropped after the app stopped watching its commit, so no `rejected` step clears it.

Rejected:

- **Never marking:** marking would be left to the app. Every integrator then had to know the race, and a conversion still spent the cells CCC offered.
- **Cleanup by the caller after a rejection:** each app would repeat the same clear, and one that forgot would stall its builds until a reload.
- **Excluding marked cells from the balances or Max:** the cache would then value cells, and a stale mark would hide funds rather than refuse a build.
- **Undoing only the rejected send:** a send chained on it, the common case, must be undone too, and the cache can find it only partly. Walking the cells it marks usable at the wallet's locks, reading each creating transaction from the bodies `markTransactions` stores, finds a child spending one of the rejected outputs. It misses a child with no output at a lock the app queries, whose other inputs then stay hidden. It relies on `getTransactionResponse`, which the abstract `ClientCache` leaves optional, and on bodies the memory cache evicts past 256. And a restored input can only be marked usable, never returned to unknown. The app can't make that walk reliable, and what it gains over a clear doesn't pay for its code (checked against `@ckb-ccc/core` 1.24.0).
- **Marking only the inputs:** no app send could then use the change, so every one would fail while a conversion is pending.
- **A second client with its own cache for the SDK:** the marks would stop being shared, and the race would return.
- **A guard per app:** the same race in every integrator, each closing it differently or not at all.

Chaining a conversion on another still pending is out of scope. Receipts and deposits are valued at the header of the block that created them, which a pending transaction doesn't have yet.
