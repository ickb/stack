# Pool Maturity Estimates

The SDK dates an order by modeling the [bot](../node/docs/policy.md) that fills it. The date is an estimate: not a protocol deadline, nor a promise that a bot holds what it takes. Four ideas cover it:

- **It models the bot:** it reads the pool and the order book, not the balance of any operator wallet.
- **It stays put:** an order counts from its request, so the date doesn't move from one read to the next. An app counting down to it from the clock sees it count down.
- **It can pass:** when the bot leaves an order waiting, the date stays in the past. A position then reads `isLate`, so an app can say "taking longer than usual" rather than "any moment" ([positions](projection.md#positions)).
- **It describes the plan:** the [direct-first walk](transaction_completion.md#direct-first) chooses the plan. The estimate never ranks plans.

## Where the date shows up

Each built conversion carries its own `readyAt`: its direct claims and its order estimate. Each position dates what the wallet already has converting, withdrawals at their claims, orders at their estimates. The [iCKB DApp](../../interface/README.md) shows one "Ready:" date, the later of the two. An app that lists conversions apart shows each on its own.

## A buyer (CKB to iCKB)

Every buy is an order ([buys are orders](transaction_completion.md#buys-are-orders)), so a buyer waits for the bot to mint. The model assumes the bot mints one deposit cap per ten-minute turn, so the wait is one turn plus one per whole cap the order asked. It doesn't check the bot funds or whether it's running.

## A seller (iCKB to CKB)

A seller waits for CKB. The model lines up the supply in time:

1. **At the request:** one deposit of CKB, the working capital the bot is assumed to hold. It drops out when a fillable seller has gone unfilled for about three turns: the sign of a bot short of CKB.
2. **Later:** each pool deposit at its claim date, earliest first.

The demand is this order plus every fillable seller priced at least as well. The date is the first one whose supply covers the demand, plus a turn.

## Accepted limits

- **A thin pool:** with a seller sitting, the date can move to the next claim, even if a bot could fill within a turn.
- **Sitting buyers:** a buyer date reads no book, so only `isLate` shows a buyer the bot leaves sitting.
- **A bot without iCKB:** a buyer date assumes the bot already holds the iCKB for the part under a cap, so a bot without it spends its first turn depositing and can fill a turn after the date, which then reads `isLate` ([the bot simulation](../node/test/bot/simulation_properties.ts) holds it to two turns plus one per whole cap).
- **Sustained selling:** the seller date runs optimistic. Wallets withdraw pool deposits far ahead of the bot. A deposit whose window passes while the bot is down waits a cycle. The bot also keeps part of its iCKB. A model change waits for a mainnet journal showing the gap.

The default order fee buys a window for a bot to fill a buy before DAO growth wears its incentive away. It's not a promise that the order completes. A buy past the fixed 10M CKB limit is refused ([the buy limit](transaction_completion.md#the-buy-limit)).
