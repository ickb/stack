# SDK Docs

The details behind the [SDK README](../README.md), one topic per page:

- [Package shape](package.md): the one public name, CCC as a peer, the runtime floor, versioning.
- [Reading the state](state_read.md): what `readState` reads, passing a state back whole, slow signers, pool and APY.
- [Node trust](node_trust.md): what the SDK checks in every node answer, what a lie can still cost.
- [The state](projection.md): balances, cell space, when an order is collected, positions, Max.
- [Limits of one transaction](transaction_limits.md): the script bounds, the input shares, outputs per conversion.
- [Building a conversion](transaction_completion.md): direct first, always an order, every transaction tidies up.
- [What a build returns](build_result.md): the result fields, narrowing on `conversionKind`, who owns the outputs, the failures.
- [History](history.md): `readHistory`, listing only completed conversions, what it leaves out.
- [Signing and broadcast](signing_and_broadcast.md): the client cache, the checks before a send, the transaction hash.
- [Confirmation](confirmation.md): the steps after `sent` and when a commit ends.
- [Pool maturity estimates](pool_maturity_estimates.md): how an order is dated, where the date shows up, what the model leaves out.
- [Words to show users](terminology.md): the word to show for each concept, what to avoid, the SDK name behind it.
