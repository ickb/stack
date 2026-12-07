# Building a Conversion

`buildConversionTransaction` tries the plans most direct first and returns the first one it can fund. Every conversion carries a limit order. Every transaction also tidies the account. What it returns is in [what a build returns](build_result.md).

## Direct first

Only completion knows if a plan is affordable: markers, remainder orders, change and fees all count. So the build completes each plan in turn, and a shortfall moves it on to the next. When none can be funded, the last shortfall is the result.

Direct-first favors a known claim date with no order fee over a faster estimated fill by the bot. So a user may get a direct withdrawal days away even when an order could fill in minutes. The [estimate](pool_maturity_estimates.md) describes the chosen plan; it doesn't rank plans.

Withdrawals pick ready deposits earliest claim first. They skip the [ring anchors](../node/docs/rebalancing.md#the-maturity-ring) that keep the pool maturities spread out. So when every ready deposit is an anchor, only an order plan is left.

## Always an order

Every conversion mints a limit order, beside its deposits or withdrawals or alone. Only a collection, amount zero, mints none.

The bot fills from the CKB of the order, or the CKB its iCKB brings in. It's usually short of CKB, so a conversion of deposits alone would give it nothing. So a plan that converts the whole amount directly leaves its last deposit or withdrawal to the order instead. The cost is the order fee, 0.01%, on that part.

## Every transaction tidies up

Completion spends every liquid cell the state offers and adds no other. It also collects the receipts, matured withdrawals and orders the bot won't fill. So expect a transaction to spend more of the account than the amount needs. The offer is sized to fit one transaction ([limits of one transaction](transaction_limits.md)).

Change is always a plain cell, at the lock that owns every output ([who owns the outputs](build_result.md#who-owns-the-outputs)).

One case is accepted: the plain-cell scan doesn't filter mining rewards by maturity. An immature reward in the account gets the transaction refused by the node, again on every rebuild until it matures.
