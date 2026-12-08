# The State

The public fields of a `State` are what a wallet shows. Two ideas shape them: each balance comes in three parts; each ongoing conversion is one position. One split, what the next transaction collects versus what still converts, feeds both, so they can't disagree.

There's no call to cancel a live order the bot would still fill. Filling it is the job of the bot, which is watched. The cost is waiting for the fill. Reopen when users ask to cancel.

## Balances

Each asset comes in three parts, which add up to everything the account holds:

- **Native** (`ckbNative`, `ickbNative`): in the wallet. The capacity of iCKB cells counts as CKB.
- **Collectable** (`ckbCollectable`, `ickbCollectable`): ready now. The next transactions, or builds of amount zero, bring it into the wallet.
- **Converting** (`ckbConverting`, `ickbConverting`): withdrawals not yet matured and orders still on the book.

What one transaction can't take, matured withdrawals or ready orders past [its share](transaction_limits.md), counts as converting until a later one collects it. Receipts past the share still count as collectable.

## Cell space

The cells of a conversion hold CKB beyond what it converts: not converted, only held until collecting the cells returns it. That's its cell space. It reads the same at the request, in the build result `cellSpace`, as at the collection:

- **An order cell:** its occupied capacity. The rest of its CKB is the amount, or what fills converted into it.
- **An order master, a receipt, a withdrawal owner cell:** its whole capacity.
- **Any other cell:** none.

`cellSpaceCollectable` is the cell space within `ckbCollectable`. So a collect screen shows the funds a collection yields and the cell space it returns apart, with one subtraction.

## When an order is collected

An order is collected when the bot would take it whole in neither direction:

- a fulfilled order, with nothing left to match;
- a buy or a sell priced under the fill cost of the bot, a fee spike included.

No age cutoff backs the rule: one would only refund an order the bot could fill but has stopped filling. So there's no automatic refund while the bot is broken.

## Positions

`state.positions` lists the ongoing conversions, newest first: one per conversion, not one per cell. A position leaves once all its parts are collected.

- **`amount`:** what its transaction took in, in the source unit, summed as the [history](history.md) sums it.
- **`progress`:** from 0 to 1, an estimate. An order by its fill, a direct withdrawal by time from its request to its claim. A part collectable now is done.
- **`collectable`:** `"none"`, `"some"` or `"all"`. Collecting takes what can be, the rest stays: holding the ready parts back would tie the withdrawals of a conversion to the bot filling its order.
- **`createdAt`:** when the conversion was requested, a `Date`.
- **`readyAt`**, **`isLate`:** only while something still converts. `readyAt` is the latest date among the converting parts. `isLate` says it has passed while the bot has left an order sitting ([estimates](pool_maturity_estimates.md)).

A transaction built outside the SDK can hold parts of both directions. It shows as two positions sharing its hash, since one amount can't mix two units. The history skips it.

## Max

`state.ckbConvertible` is the most CKB a CKB-to-iCKB conversion can always take: the amount for a Max button. It's the CKB the next transaction is offered, less the cells and a fee bound for its order, the one shape a buy takes ([buys are orders](transaction_completion.md#buys-are-orders)). It's at most what the next buy takes ([the buy limit](transaction_completion.md#the-buy-limit)). It's never negative.

`state.ickbConvertible` is the iCKB Max: the most iCKB one transaction can sell. A sale needs no iCKB beyond the amount. It does need CKB for its own cells, such as the order, its master and the change. It also needs CKB for the fee. The iCKB Max sets none of that aside. So a wallet without that much spendable CKB gets `insufficient-capacity` even at the iCKB Max; the fix is to collect or add CKB first.

For an account with thousands of cells, a Max can be well below the balance ([limits of one transaction](transaction_limits.md)).
