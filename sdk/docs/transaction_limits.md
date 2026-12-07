# Limits of One Transaction

The deployed scripts bound what one transaction can carry. So the SDK offers each transaction a fixed share of the account, largest first, and leaves the rest to later transactions. That's why a Max can sit below the balance.

## The bounds

- **2,048 inputs:** the iCKB xUDT script refuses more inputs, of any lock or type, once an iCKB cell is among them.
- **330 orders:** the limit order script runs out of heap around there. The [contracts tests](https://github.com/ickb/contracts/pull/23) pin it.
- **256 withdrawals:** the DAO script reads one byte of a deposit-header index.
- **64 outputs:** the DAO script refuses more in a transaction that uses it.

The DAO limits come from the deployed script, not from a consensus cap. Cycles don't bind: even a full transaction stays far below what a block allows.

## Shares of the inputs

Each kind of input gets a fixed share, which add up to the 2,048 inputs: plain cells, iCKB cells, receipts, ready withdrawals, collected orders, plus room for what a plan withdraws or matches. Each share takes the largest first. Anyone can send cells, or place orders under the lock of a user, so dust sorts last and can't crowd value out.

The balances still count everything the account owns. Only the two Maxes, `ckbConvertible` and `ickbConvertible`, count the shares alone. So for an account with thousands of cells a Max can be well below the balance, and each conversion compacts its share. Between the Max and the balance:

- an iCKB amount is `exceeds-one-transaction`, since every plan spends the whole amount in iCKB;
- a CKB amount fails at completion as `insufficient-capacity`, since the CKB Max also sets aside the cells and fee.

## Outputs per conversion

The 64 DAO outputs leave room for 60 deposits beside the receipt, the order, its master and the change, or 59 with an iCKB change. Each withdrawal request takes two outputs, a request plus its owner cell, so a conversion holds 30 beside the order, its master and the two changes.

There's no lower cap. A large depositor can send several transactions. Through the SDK the rest becomes an order the bot refills one cap at a time: only a fee and a wait more.

## A dropped large transaction

A node only labels a transaction above 70M cycles as large. After a reorg, it doesn't put such a dropped transaction back in its pool, so it's lost without a record: a case [a commit](confirmation.md#when-it-ends) doesn't end on its own. Only a large collection under a quantum-resistant lock can reach that.
