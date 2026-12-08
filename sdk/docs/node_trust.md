# Node Trust

The SDK trusts no node answer. Whatever it can check against a hash, it checks.

One value a lying node can still change reaches a build: the fee rate, sampled from the node unless the [picker](../../interface/docs/converting.md#the-fee-rate) of the wallet sets it. It's capped at the default CCC ceiling of 10,000,000 shannons per kB, or at the [fee cap](../node/docs/runtime_config.md#the-fee-cap) of the bot. Every build reads it. A wallet shows the fee it prices as the [network fee](build_result.md#the-result) before signing.

A node can also hide cells: that changes what a build chooses, never what any cell is worth. The [rebalancing](../node/docs/rebalancing.md#the-rules) of the bot is the case where that choice costs.

Whatever else a lying node can still change is for display only. The send adds its own checks ([signing and broadcast](signing_and_broadcast.md#before-the-send)).

## The verified client

Every read in `readState` and in the checks of `commitTransaction` goes through a wrapper the SDK puts on the client it's given, so an app can't forget the checks:

- every header against its own hash;
- a header read by number against the number asked for;
- every transaction read by hash against the hash of its body.

Cached entries are checked again too. So a wrong cache entry, even one a reorg left behind, can only refuse a build or skip a cell.

## The tip parent

The state is priced at the parent of the tip, not the tip: a tip can still lose a one-block race. A transaction naming it is then refused after signing. The parent is bound two ways:

- **Age:** it can't trail the local clock by more than five minutes for the bot, thirty for a wallet. That catches an honest node that has fallen behind.
- **Chain:** completion names it as a header dep. So a header a node invented prices nothing the chain accepts.

## What stays display only

- **Pool and APY:** `state.poolCkb` sums the pool deposits the node lists, which nothing verifies. A forged deposit that reaches a build is still caught at the send. `state.apyPercent` reads two linked headers, both checked, but a node can invent a consistent pair.
- **History:** `readHistory` reads the transaction index of the node, which nothing checks. A node can hide an entry, misdate it, or list a transaction it invented. The bodies and headers behind each entry are checked against their hashes.

## The cache

The default CCC cache is smaller than a pool spans in deposits, or a large book in order origins. So the SDK exports `CACHE_SIZES` for the client cache ([set up a client](../README.md#set-up-a-client)). It exports numbers rather than a ready cache, since the cache belongs to the whole app: one that shares the client adds its own needs on top.
