# Building a Conversion

`buildConversionTransaction` builds a buy as one limit order. A sale it tries most direct first and returns the first plan it can fund. Every conversion carries a limit order. Every transaction also tidies the account. What it returns is in [what a build returns](build_result.md).

## Buys are orders

A CKB-to-iCKB conversion is always one limit order, which the bot fills. The SDK never deposits a buy directly. The protocol is unchanged, so anyone can still deposit by hand.

The bot deposits one cap per turn, so the pool maturities stay spread out and withdrawals find deposits close to their claim. On mainnet, the large buyers who deposited directly bunched them: they later withdrew directly too, taking the deposits closest to their claim, often the bot's, and leaving their own fresh ones. It's simpler as well: there is no deposit plan to walk, and the [Max](projection.md#max) has one shape.

Rejected:

- **A cap on deposits, a size threshold or a forecast of the order book:** each keeps the deposit walk and adds a guess.
- **A bot making several deposits per turn:** it bunches the maturities the same way.

Accepted: a large buy waits for bot turns, about one deposit cap per turn beyond the iCKB the bot holds, and every buy needs a running, funded bot. The order fee, 0.01%, is under two days of DAO interest at mainnet's 2.0% a year (November 2026). A direct deposit would cost more: its 82 CKB of occupied capacity goes to whoever withdraws it, about 0.08% of a cap.

### The buy limit

A buy whose [estimated date](pool_maturity_estimates.md#a-buyer-ckb-to-ickb) lies more than 14 hours, 84 bot turns, past its request is refused as `exceeds-buy-limit`, counting first the CKB still unfilled in the wallet's own buys the bot would fill. The CKB Max stops there too, so Max never offers an amount the build refuses, and an app names Max as the most to enter. At today's deposit cap of about 121,000 CKB, the limit is about 10M CKB, less the wallet's own buys still filling.

The wallet's own buys count because the bot fills the newer, better-priced buys first. Without them, Max offered about 10M CKB again right after a Max buy, and three such buys in a row left the oldest unfilled past its margin. Only a buy the bot would still fill counts: one it wouldn't is collected back and takes none of the limit.

The order's price is fixed when it's placed, at the exchange rate less the 0.01% order fee. iCKB gains on CKB at the DAO rate, 2.06% a year as mainnet measured over the 12.5 days to block 21,203,206, so after about 1.79 days the bot would lose filling the rest. The order then sits unfilled until the wallet collects it back. At 14 hours the bot still keeps about two thirds of the margin. A 10M CKB buy covers 99.45% of all mainnet NervosDAO deposit requests, and 98.45% of those in 2025 and 2026 (every DAO transaction to block 21,203,289). The largest iCKB buy so far was about 2.55M CKB.

The limit is a date, not an amount: the one buyer date formula owns how fast the bot deposits, so the limit grows with the deposit cap, and follows the formula if the bot later deposits more per turn.

Rejected:

- **No limit:** a large buy outlives the margin and comes back unfilled after about 1.8 days.
- **A fixed CKB amount:** it repeats the bot's deposit rate outside the date formula.
- **A limit by pool size:** the pool's size doesn't change how fast the bot fills a buy.
- **1M CKB:** it covers only 88.5% of recent deposit requests.
- **20M to 30M CKB:** it spends most of the margin for a handful of holders.
- **Every buy on the book:** it's closer to the bot's shared throughput, but anyone could lower every buyer's limit by keeping a large buy open: a 10M CKB buy blocks every SDK buy for about 14 hours, for about 1,700 CKB a day in order fees.
- **A limit per buy only:** back-to-back buys from one wallet outlive the margin as one large buy would.
- **A `maximum` in the refusal:** it repeats Max, and for a wallet holding just over the limit it names an amount that fails as `insufficient-capacity`, since Max also sets aside the cells and fee.

Accepted: the limit counts one bot and the wallet's own buys, no other buyer or seller. More liquidity makes it err tight, and other users' newer buys can still crowd out an older order, though the largest iCKB buy so far was about 2.55M CKB. A sale has no such limit, since its order only gets better for the bot over time. The bot's own matching budget is the unlimited one-transaction amount: it fills orders and never buys.

## Direct first

A sale withdraws pool deposits directly where it can. Only completion knows if a plan is affordable: markers, remainder orders, change and fees all count. So the build completes each plan in turn, and a shortfall moves it on to the next. When none can be funded, the last shortfall is the result.

Direct-first favors a known claim date with no order fee over a faster estimated fill by the bot. So a user may get a direct withdrawal days away even when an order could fill in minutes. The [estimate](pool_maturity_estimates.md) describes the chosen plan; it doesn't rank plans.

Withdrawals pick ready deposits earliest claim first. They skip the [ring anchors](../node/docs/rebalancing.md#the-maturity-ring) that keep the pool maturities spread out. So when every ready deposit is an anchor, only an order plan is left.

## Always an order

Every conversion mints a limit order, beside its withdrawals or alone. Only a collection, amount zero, mints none.

The bot fills from the CKB of the order, or the CKB its iCKB brings in. It's usually short of CKB, so a sale of withdrawals alone would give it nothing. So a plan that withdraws the whole amount directly leaves its last withdrawal to the order instead. The cost is the order fee, 0.01%, on that part.

## Every transaction tidies up

Completion spends every liquid cell the state offers and adds no other. It also collects the receipts, matured withdrawals and orders the bot won't fill. So expect a transaction to spend more of the account than the amount needs. The offer is sized to fit one transaction ([limits of one transaction](transaction_limits.md)).

Change is always a plain cell, at the lock that owns every output ([who owns the outputs](build_result.md#who-owns-the-outputs)).

One case is accepted: the plain-cell scan doesn't filter mining rewards by maturity. An immature reward in the account gets the transaction refused by the node, again on every rebuild until it matures.
