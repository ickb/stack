# Matching

How the bot picks which orders to fill each turn: progress from the inventory at hand, not the best combination across the book.

## The loop

The bot places no orders. Its book is every order past par, priced better for the bot than the DAO exchange rate, whoever owns it. It shuffles the book once with a logged seed, from the hash of the block the state was read at. Then it repeats:

1. Size the largest fill of each order the remaining balances can pay.
2. Probe the exact matcher. Subtract ten mining fees from the exchange value of the fill.
3. Take the fill returning most per unit of value paid. Apply its balance changes.

The ten-fee margin pays for the rebalancing a fill commits the bot to. The loop stops when no payable fill clears that cost, or at 58 partials. The cap leaves room for other outputs under the 64-output limit of the deployed DAO script.

There's no second profit gate on the whole transaction: housekeeping fees don't veto a match that already passed its own gate.

Every order in the transaction stays its owner's to spend. If an owner melts or replaces one first, or another bot fills it, the node rejects the whole transaction, the other fills with it, and the turn fails ([the bot loop](loop.md)). This is accepted: the next turn rebuilds from the chain, and an owner who repeats it pays a fee and risks a fill past par each time.

## Sizing and rounding

Each fill is sized to the largest payment the remaining balances cover: the whole order when they cover it, else the largest partial that leaves the minimum match. Only that payment is probed.

The contract rounds each take down to whole units, so the value of a fill doesn't grow with every unit paid. Now and then the largest payment nets zero after the ten-fee cost while a smaller one gains, and the bot skips the order that turn. The gain skipped is less than one base unit of the asset that rounds: under one shannon when the CKB side rounds, under one iCKB base unit when the iCKB side does. An iCKB base unit is worth at least one shannon, and more as the DAO accrues, so that bound can sit a little above one shannon.

This is accepted. iCKB's value changes over time relative to CKB, so no order stalls indefinitely: the exchange ratio moves a skipped sell into profit at a later turn, and a skipped buy out of it until the wallet collects it back as an [order no bot would fill](../../../interface/docs/converting.md#orders-no-bot-would-fill). Probing every payment would recover a gain of less than one base unit, at the cost of a scan of payments for every order at every step. The [match property](../test/bot/match_properties.ts) allows exactly this skip and fails on any other gaining fill left on the book.

## Why not search the book

Minimum fills, rounding, fixed fees and the partial cap make the best combination across the book hard to find: a bounded search can spend its budget in dead ends. So the bot promises progress per turn instead. The cost:

- **Crosses:** buyers and sellers fund each other only across successive fills. A cross that needs both directions at once from empty inventory isn't tried.
- **Waiting:** a whole-only order beyond the balances waits. A losing order is never a bridge.
- **No service promise:** better-priced orders can win again and again. Shuffling breaks ties of fixed order, not price priority.

## Partials and the refill threshold

A partial leaves at least the minimum match of the order. An order smaller than twice that minimum is taken whole or left. This avoids stranding a fresh remainder under the fill-cost floor when the balance of the bot is just short of a full fill.

The default minimum of the SDK is `2^36` shannons, about 687 CKB.

**The coupling:** twice the minimum, converted to iCKB, must stay below the refill threshold of the bot. Otherwise a buyer can be too large to fill whole yet too small to split, while the bot still holds enough iCKB not to refill. The coupling is documented at both [`CKB_MIN_MATCH_LOG_DEFAULT`](../../src/order/info.ts) and [`ICKB_REFILL_BELOW`](../src/bot/policy.ts).

The minimum is a rough guard, not a promise about future fees or prices: the remainder of an aged buyer can still turn unprofitable. The rule also refuses profitable splits inside the whole-only band, so a bot slightly short of the whole amount of a seller leaves it waiting.
