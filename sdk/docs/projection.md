# The Projection

How one state read becomes the `State` a wallet shows, beside the internals the next transaction plans with.

`projectState(system, account, userOrders, changeLock)` turns one state read into one `State`. Its public fields are what a wallet shows; what the build and completion need (the offered cells, receipts, collections, the change lock, the book and the pool) rides under the SDK's own key ([public fields and internals](state_read.md#public-fields-and-internals)). `changeLock` is the recommended lock of the signer, which owns every output a conversion creates.

## Balances

Each asset's balance comes in three parts, which add up to everything the account holds:

- **Native** (`ckbNative`, `ickbNative`): in the wallet, the capacity of iCKB cells counted as CKB.
- **Collectable** (`ckbCollectable`, `ickbCollectable`): ready now, the CKB with its [cell space](#cell-space), `cellSpaceCollectable`. All the receipts, the matured withdrawals and the orders to collect that one transaction takes. The next transaction, or a build of amount zero, brings it into the wallet. Receipts past one transaction's share count here too, collected by the ones after.
- **Converting** (`ckbConverting`, `ickbConverting`): withdrawals not yet matured and orders still on the book, plus ready ones past one transaction's share ([limits of one transaction](transaction_limits.md)).

The SDK gives the three parts rather than totals: every app subtracted the totals to show them, and one showed the native-plus-collectable total as "in wallet".

## Cell space

A conversion's cells hold CKB beyond what it converts: not converted, only held until collecting the cells returns it. That's its cell space. One internal rule values it cell by cell, for the cells a build creates (its result's `cellSpace`) as for the cells a collection spends, so a conversion's cell space reads the same at its request and at its collection:

- **An order cell:** its occupied capacity. The rest of its CKB is the amount, or what fills converted into it.
- **An order's master, a receipt, a withdrawal's owner cell:** its whole capacity. A receipt holds beyond its occupied part the CKB for the outputs its collection creates.
- **Any other cell:** none. A deposit holds the amount; a withdrawal request holds its deposit's capacity, all of it received: the iCKB paid for its free part, and its occupied part comes with it.

`cellSpaceCollectable` is the cell space within `ckbCollectable`. The rest is the CKB the collection yields: the matured withdrawals' and the orders' beyond their cell space. So an app shows what a collection returns before building it: the iCKB and CKB it yields, and the cell space it returns, apart. A request collects the same, so its preview can show it as well. Like `ckbCollectable`, it counts receipts past one transaction's share. The accepted cost is one subtraction for the yielded CKB.

Rejected:

- **Taking the cell space out of `ckbCollectable`:** the three parts would stop adding up to what the account holds, and an app adding them for a balance would drop it without notice.
- **The build result naming what its transaction collects:** a collection and a request both collect the set of the state unchanged, and an app shows what is collectable before any build.
- **A figure per position:** a collect screen shows one total, so every position would carry a field for it.
- **The cell space still converting:** no app shows it apart; `ckbConverting` keeps it.

## Ready or converting

The projection splits the account into what the next transaction collects and what stays converting. The split alone decides collecting, and both the balances and the positions read it, so they can't disagree:

- **An order:** collected when the bot would take it whole in neither direction ([when an order is collected](#when-an-order-is-collected)). Created at its mint block, the one of its master. Converting, it is dated by its [fill estimate](pool_maturity_estimates.md).
- **A withdrawal group:** collected once matured. Created at its request block, dated by its claim.
- **A receipt:** collected at once. Created at its deposit block.

One transaction completes at most 256 matured withdrawals. It collects at most 128 ready orders, the largest first ([limits of one transaction](transaction_limits.md)). A matured group or a ready order past its cap goes with a later transaction: it counts as converting, in the balances and on its position alike. A matured group keeps its claim; a ready order is dated at its request, since it waits for a transaction, not for the bot's fill estimate. Both are past dates.

A date only describes what stays converting, and may lie in the past: an order's estimate counts [from its request](pool_maturity_estimates.md#the-anchor), and a matured withdrawal past the cap keeps its claim. Rejected: one internal date deciding the split, a date at or before the tip meaning ready. It would collect an order whose estimate has passed while the bot would still fill it, and a collectable part would need a made-up date at the tip.

## Positions

`state.positions` lists the account's ongoing conversions, newest first: one per conversion, not one per cell. The parts the account holds (its order, its direct withdrawal requests, its receipts) are grouped by the transaction that created them. A position leaves once all its parts are collected. An app should show what a user did, a conversion, rather than its parts: a wallet listing the parts showed the direct part of one conversion as a separate withdrawal.

- **`amount`:** what its transaction took in its direction at the account's locks, in the source unit, summed as the [history](history.md) sums it: an order what its mint offered, a request its deposit's iCKB, a receipt its deposits' whole capacity. `readState` reads that transaction, cache first, so a conversion's amount doesn't drop to its order's once the next transaction collects its receipt.
- **`progress`:** from 0 to 1, an estimate. An order by the fill its cell shows: the share of its value, at its own ratio, already on its output side. A direct withdrawal linearly in time from its request to its claim, 0 when the scan saw a request newer than the read. A part collectable now is done, a receipt always, and so is a part already collected. The parts are weighted by their amount, and a position worth nothing reads 1.
- **`collectable`:** `"none"`, `"some"` or `"all"` of its parts can be collected now; collecting takes those, and the rest stays. Collecting part of a conversion is allowed on purpose: its parts are separate cells, and holding the ready ones back would tie most of a CKB-to-iCKB conversion, its receipts, to the bot filling the order for its remainder.
- **`createdAt`:** the conversion's block time, a `Date`.
- **`readyAt`**, **`isLate`:** only while something still converts, `collectable` `"none"` or `"some"`; a position all collectable waits for nothing. `readyAt` is a `Date`, the latest date among its converting parts, for display: past it, the funds are due. `isLate` says the position is overdue: its `readyAt` has passed and one of its orders is overdue, its own date passed, the bot would still take it whole, and it has sat on the book without a fill for over an eighth of an epoch, [the bot's sitting rule](pool_maturity_estimates.md#a-seller-ickb-to-ckb). A late order beside a part that converts later is not late yet: a late position's date has always passed. An app can then say it's taking longer than usual rather than any moment. The SDK computes in unix ms and converts once, at the boundary.

Only a transaction built outside the SDK holds parts of both directions. It shows as two positions sharing its hash, since one amount can't mix two units, and the history skips it.

## When an order is collected

An order is collected when the bot would take it whole in neither direction ([`isCollectable`](../src/order/fill.ts)). That covers two cases:

- a fulfilled order, with nothing left to match;
- a buy or a sell priced under the fill cost of the bot.

A fee spike refuses a sell just like a buy.

No age cutoff backs the rule: one would only refund an order the bot could fill but has stopped filling. The bot is watched anyway. The cost is no automatic refund while the bot is broken. The SDK offers no call to cancel a live order the bot would still fill either: filling it is the job of the bot, which is watched, while a cancel call would be one more public API to keep. For cancel, the cost is waiting for the fill, however long the inventory of the bot takes. Reopen when users ask to cancel.

## The CKB a conversion can take

`state.ckbConvertible` is the most CKB a CKB-to-iCKB conversion can always take: the amount for a Max button. It's the CKB the next transaction is offered ([its share](transaction_limits.md#shares-of-the-inputs) of cells, receipts and collections) less:

- the outputs of an order-only conversion, all under `changeLock`: the order cell, its master, a plain change, an iCKB change;
- a fee bound for that shape over every input the next transaction is offered, with the largest witness a supported wallet signs (JoyID), plus 1 CKB.

It's never negative.

Why an order-only shape, the one with the fewest cells to fund: an order brings the bot the CKB it's usually short of. Its 0.01% fee comes back as DAO interest in under two days. A deposit shape was rejected: it needs a receipt reserve, plus a round-down for remainders an order can't represent. The planner still tries deposit plans first. It takes one when it can fund it.

One limit is accepted: at Max the walk first completes every deposit plan above the order-only one. That's unnoticeable at ordinary sizes. It takes around ten seconds only from millions of CKB on a thousand cells.

For iCKB, `state.ickbConvertible` is the Max: the iCKB of the offered cells, receipts and collectable orders. An iCKB-to-CKB conversion needs no iCKB beyond the amount.
