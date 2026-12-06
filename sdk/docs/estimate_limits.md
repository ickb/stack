# Estimate Limits

Where the [estimated dates](pool_maturity_estimates.md) show up, what the order fee buys and what the model leaves out on purpose.

## The date on screen

Each built conversion carries its own `readyAt`, counted from the tip: its direct claims and its order estimate. A collection, which takes only what's ready, carries none.

Each position dates what the wallet already has converting by its `readyAt`: pending withdrawals at their claims, pending orders at their estimates.

A consumer that lists conversions apart, like NervDAO's Collect step, shows each date on its own. The stack interface shows one "Ready:" date, the later of the two.

The [direct-first walk](transaction_completion.md#the-plan-walk) chooses the plan. The estimate describes that choice; it never ranks plans.

## The order fee

The default order fee, 0.01%, lives beside the order quote in [`src/order/conversion.ts`](../src/order/conversion.ts). It buys a window for a bot to fill a buy before DAO growth wears away its incentive. It's not a promise that the order completes.

## Accepted limits

- **A thin pool:** with a seller sitting, dropping the assumed working capital can move the date to the next claim, even if a bot could fill within a turn. A careful date is preferred to keeping a list of operator balances.
- **Sitting buyers:** a buyer's date reads no book, so a fillable buyer sitting for over a turn moves no date. It's a display signal only: past its date, its position reads `isLate`. Add it to the model only when a journal shows buyers sitting.
- **Requests in flight:** withdrawal requests already sent aren't counted as dated supply. The simpler policy was preferred.
- **Sustained selling:** the seller date runs optimistic in three ways, none modeled. Wallet plans withdraw surplus deposits up to seven days ahead (`WALLET_LOCK_UP`) while the bot looks one hour ahead, so those deposits never reach the book. A deposit whose window passes while the bot is down rolls a cycle: the date jumps at the next refresh. And the bot withdraws at most its iCKB beyond the 20,000 it keeps per claim cluster, so a cluster larger than that waits a cycle. A model change waits for a mainnet journal showing the gap.
- **Scan cost:** the pool is read by direct scans, whose cost grows with the pool. A snapshot written by the bot would need a format identity, a writer, a reader, freshness and fallback rules. None exists yet.
