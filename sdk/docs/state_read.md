# Reading the State

What `readState` reads, under which timing rules, plus the pool figures it adds. How it scans is in [scans](scans.md). What a node can still lie about is in [node trust](node_trust.md).

## The call

`readState(signer)` is the one public read. It asks the signer for its locks on every call, the recommended one first, so the next read scans an address the wallet adds. It reads under `WALLET_LOCK_UP`, keeps the recommended lock with the internals, then projects the result ([the projection](projection.md)) and reads each position's transaction for its whole amount ([positions](projection.md#positions)).

Underneath, the internal `readRawState(client, locks, lockUp, maxFeeRate?)` reads the account, the iCKB pool and the order book in one go ([the order of reads](#the-order-of-reads)). The bot calls it directly, with the locks of its own keys, `BOT_LOCK_UP` and its fee cap, then works from the internals alone:

- **`maxFeeRate`:** caps the fee rate the node samples, through the CCC `getFeeRate`. Everything that reads the state then plans at one rate: completion, the planned fee, the collect rule, the estimates. The bot config refuses a cap under the CCC minimum fee rate, so the read takes it as given. CCC would read zero as no cap at all.
- **`depositCapacity`:** the CKB a cap-sized deposit takes at the sampled exchange ratio. It's computed once here, for the planners, the estimates and the bot.
- **`lockUp`:** the timing rules of the caller for withdrawal requests, carried with the internals. Deposits carry a sampled `claimEpoch`. Readers apply the policy of the caller to decide if one is ready.

## The order of reads

The read starts the cell scans and the fee rate beside the live tip and its parent, since neither needs a header. Only the steps that value at the tip wait for it: a deposit's interest and claim epoch, a withdrawal request's readiness. On testnet, warm, the tip and its parent took about 530 ms one after the other, and the scans after them another 400.

So a scan may list a cell from a block after the parent the state is priced at, as it already could from the live tip's block. Each reader tolerates it:

- **A deposit:** its claim epoch from the parent lands in its own epoch, inside the margin, so it rolls a cycle, or a cycle on when the parent's epoch is earlier. Its interest at the parent is a few blocks' worth negative, so the pool's CKB reads a shade low.
- **A withdrawal request:** its claim lies after its own block, so after the parent: it isn't ready, and its progress clamps at zero.
- **An order:** it isn't sitting, and its date counts from its own block.
- **A receipt, a position's history:** both read their own block, never the parent.

A scan that answers before the tip read may also predate a block the parent includes, as an indexer lagging its node already could. A cell spent there then reads as live: the same race as one spent between the read and the send. The node refuses the dead input, and the next read sees it gone.

## Public fields and internals

An app should only learn what it shows its users. So `State`'s public fields are the exchange ratio, the balances in three parts, the cell space collectable now (`cellSpaceCollectable`), the two Maxes, `hasCollectable`, the positions, the pool's CKB and the APY, all plain values ([the projection](projection.md)). Everything else the read knows (the tip, the fee rate, the book, the pool deposits, the policy, the change lock, the offered cells and collections, the available totals) sits under one field keyed by a `Symbol()` that `src/internal.ts` creates and the entry never exports. `buildConversionTransaction` reads it there; a state without it, made by hand or read by another copy of the SDK, throws "state missing", a defect. The same key carries a build result's send deadline to `commitTransaction`, undefined when it requests no withdrawal; a result without the key throws "build result missing" there. The bot and the generator import the SDK source, so they reach it through the internal `internalsOf`.

Why: every public field is a promise under [Epoch SemVer](package.md#versioning), and apps learn the API from the public types. When the internals were public, an integrator showed the native-plus-collectable total as "in wallet", and summed the history's parts into a separate withdrawal.

Rejected:

- **A class with private fields** (2026-11-11): a spread, as `{ ...state, extra }` or a React state update makes, drops `#private` fields and the prototype, so the copy couldn't build.
- **A `WeakMap` keyed by the state:** a spread copy is a new object, so it would lose the internals just the same.
- **`Symbol.for`:** the global registry hands the key to any code, so a hand-made state, or one from another SDK copy with internals of another shape, would pass the check.
- **The key in the public type:** API Extractor would then require exporting the internals' type, the surface this keeps out.

The tradeoff: only an own enumerable symbol field survives, so a spread copy keeps it but a copy built from string keys drops it: JSON, `structuredClone`, a worker message. A state or a build result must reach the SDK as it was returned, or a spread of it, never deep-copied.

TanStack Query's structural sharing rebuilds a refetched plain object from its string keys (5.107.1), so whatever carries the key also carries an own enumerable `Symbol.toStringTag`, set beside it by `withInternal`: such a library then sees no plain object and keeps it whole, and a spread still copies both symbol fields. One tag, `"@ickb/sdk"`, serves a state and a build result alike: it names who owns the object, which is what a reader of a console needs, without each carrier naming its kind. Without it, a build result held in a query loses its key at a refetch, and `commitTransaction` then refuses it.

## Lock-up presets

[`src/dao.ts`](../src/dao.ts) defines two presets. A person can leave a wallet popup open, so `WALLET_LOCK_UP` has wider margins than `BOT_LOCK_UP`.

Each preset can send a fresh, ready request: `0 < broadcastReserve < minLockUp < maxLockUp`, with `maxLockUp` at most one DAO cycle. Only those two policies reach the read, so a unit test on them pins the rule, rather than a check on every read.

A policy option on `readState` was left out. Under `WALLET_LOCK_UP` a direct withdrawal may have to be sent as little as thirty minutes after its build. So a signer slower than that, such as a multisig collecting signatures over hours, can see a direct iCKB to CKB conversion end `expired`, again after each rebuild. Taking a policy would add the runtime check above to every read, for custodians nobody has asked for yet. Reopen when one does.

## Pool and APY

`state.poolCkb` totals the CKB the pool deposits hold, capacity plus DAO interest to the tip, from the deposits the read already valued: it takes no read of its own. Apps show it as the TVL. The state carries no iCKB total of the pool: no app showed one, and the CKB figure is the value locked.

`state.apyPercent` is the nominal yearly DAO rate in percent. It comes from the live tip header and its parent, the header the state is priced at:

```text
(ar_live - ar_parent) / ar_parent × L × 6 × 365 × 100
```

`ar` is the accumulated rate in the DAO field of each header. `L` is the epoch length in blocks of the live header.

The accumulated rate grows each block by the share of that block in the secondary issuance of its epoch (`util/dao` in nervosnetwork/ckb). So one block of growth times a year of blocks gives the rate without the noise of block timestamps. The epoch length of the live header counts, since its block is the one the growth was issued in. Across an epoch boundary the parent would give the length of the previous epoch, about 15% off.

It's computed in bigint fixed point, then converted to a number once. The rate is nominal, not compounded.

At mainnet block 20,977,589 this gave 2.035878%, against 2.031789% for the seven-day window of NervDAO and 1.98% in Neuron.
