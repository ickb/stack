# Converting and collecting

The funds of a conversion come back on a date: an order once a bot fills it, a direct withdrawal on its claim date. A CKB-to-iCKB conversion is always an order ([buys are orders](../../sdk/docs/transaction_completion.md#buys-are-orders)). Every transaction also collects what's ready.

## Dates

One [estimated date](../../sdk/docs/pool_maturity_estimates.md) covers the converting funds of the wallet plus the new request: the latest `readyAt` of the SDK positions still converting and the preview's date. It counts from the device clock, since the SDK keeps the chain's time to itself; a clock that's off moves the label by as much. Once that date has passed, the label reads "any moment", or "taking longer than usual" while a position `isLate`. With nothing converting and a collection previewed, it reads "collectable".

## Quotes and order price

Form quotes use the SDK [default order fee](../../sdk/src/order/conversion.ts), so every order from the app asks the same price, apart from a [dust order](balances.md#dust-orders). None can buy priority: a [bot fills by price](../../sdk/node/docs/matching.md), at equal price in an order of its choosing, only while it holds the other side. So no order is promised eventual service: the intent line says "when a bot fills it". An order the bot wouldn't take whole comes back with the next transaction ([collection](#collection)).

The preview's Fee is everything the conversion costs: the SDK `conversionFee`, what the minted order gives up to a bot, plus the network fee. NervDAO's Fee is the same sum, so the word means one thing in both apps. A collection mints no order: its Fee is the network fee alone.

The completed preview shows the actual plan: a standing order, alone or beside direct withdrawals. Every conversion mints one ([always an order](../../sdk/docs/transaction_completion.md#always-an-order)). Its rounded output can differ from the form quote. The SDK chooses the [first fundable direct-first plan](../../sdk/docs/transaction_completion.md#direct-first), not the plan with the earliest estimated completion.

## Collection

Every transaction also collects fulfilled orders, receipts and matured withdrawals, within the SDK batch limits. Setting the amount to zero collects what's ready without requesting a new conversion. The intent line of a collection says whether a withdrawal or order stays converting after it.

## Orders no bot would fill

Live orders join that collection when the current whole-fill profitability rule of the bot refuses them in both directions. The rule is judged at the fee rate the wallet picker chose:

- **Auto:** the sampled rate of the node.
- **Economy:** the 1000 floor.
- **Custom:** whatever the user typed.

A bot that caps its rate lower than the chosen one may still fill an order this rule collects. The user gets the funds back less the fee, so the app doesn't guess at the cap of any bot. A fee spike refuses a sell as it refuses a buy.

The SDK applies the rule when it projects the state, so the app and the generator can't disagree. Neither cancels an ordinary live conversion just because the user signs again or its estimated date passes: an outage mustn't make collection silently cancel every waiting order.
