# Balances

The form shows two figures per asset: what the wallet holds and the Max one transaction can convert. They differ, since change, an order master and fees still need CKB.

## In wallet

CKB "in wallet" counts the capacity of both plain cells and iCKB cells, since iCKB cells can fund a transaction too. It's liquid capacity, not an amount that can all be converted.

## Max

CKB Max uses the SDK `ckbConvertible`, which sets those aside. iCKB Max uses `ickbConvertible`. Both include collectable funds, up to what one transaction is offered. Neither shows while its bound is zero, since it would only set 0. On testnet the faucet link always shows under CKB on the side converted to. On the side converted from, it takes the place of CKB Max while there's no CKB to convert.

An iCKB amount past Max but within the balance fails as "More than one transaction can convert", the SDK `exceeds-one-transaction`: only the share of one transaction binds there. The next transactions merge the cells.

Past CKB Max the reason keeps its own message, since that gap is mostly the cells and the fee every transaction pays.

Past what the next buy takes, CKB Max stops and the amount fails as "Enter at most {Max} CKB", the SDK `exceeds-buy-limit` ([the buy limit](../../sdk/docs/transaction_completion.md#the-buy-limit)), Max rounded down to two significant digits so it still holds. When buys from the wallet that are still filling take the whole limit, Max is zero and the amount fails as "Wait for a bot to fill your converting CKB" instead.

## Rounding

Balances show two decimals, truncated so a figure never exceeds what the wallet holds. The accessible label keeps the exact value. Phones compact large figures ("123.45K") to fit a third of the card.

## Cell space

The cells of a conversion hold their own cell space beside the amount it converts. The status of a request preview names that capacity (the SDK `cellSpace`) and says collection returns it. The balance figures still count it, since the wallet holds it.

## Dust orders

For iCKB-to-CKB requests below the normal order threshold, the SDK can build a discounted dust order when it finds actionable terms. When none exist, it asks for a larger amount. A dust order can help recover the CKB capacity backing a small iCKB cell.

Its order fee is about ten times the fee rate in shannons, above the default fee. So the form quote overstates its output by that difference. The Fee of the preview counts it, as the conversion fee of the order.
