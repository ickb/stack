# What a Build Returns

`buildConversionTransaction` returns a completed transaction ready to commit, or the reason it couldn't build one. A conversion and a collection return different shapes, so a caller narrows on `conversionKind` first. How it picks the plan is in [building a conversion](transaction_completion.md).

## The result

Every successful result carries:

- `tx`: the completed transaction, funded from the cells of its state read.
- `networkFee`: the fee completion priced, the most the [send](signing_and_broadcast.md#before-the-send) lets it pay.
- `conversionKind`: `order`, `direct-plus-order`, or `collect-only` for a collection.

A conversion also carries:

- `readyAt`: when this conversion alone is expected collectable, a `Date` ([estimates](pool_maturity_estimates.md)). What is already converting is dated by the positions.
- `cellSpace`: the CKB its cells hold beyond the amount, returned when collected ([cell space](projection.md#cell-space)).
- `conversionFee`: the CKB the order gives up. The direct part pays none, which is why `quoteConversion` gives no fee.

A collection carries none of the three, since it converts nothing:

```ts
import { ccc } from "@ckb-ccc/core";
import type { ickb } from "@ickb/sdk";

type Built = Extract<ickb.ConversionTransactionResult, { ok: true }>;

/** One line of preview: a collection has no date, cell space or conversion fee. */
export function previewText(built: Built): string {
  const networkFee = `network fee ${ccc.fixedPointToString(built.networkFee)} CKB`;
  if (built.conversionKind === "collect-only") {
    return `Collect, ${networkFee}`;
  }
  const { readyAt, cellSpace, conversionFee } = built;
  return [
    `Ready: ${readyAt.toLocaleString()}`,
    `conversion fee ${ccc.fixedPointToString(conversionFee)} CKB`,
    networkFee,
    `cell space ${ccc.fixedPointToString(cellSpace)} CKB, returned when you collect`,
  ].join(", ");
}
```

Pass the whole result, or a spread copy, to `commitTransaction`: it carries the send deadline of its withdrawals out of sight ([pass it back whole](state_read.md#pass-it-back-whole)).

## Who owns the outputs

Every cell the build creates for the user, change included, belongs to the recommended lock of the signer, read once with the state. Max was sized for that lock, so it still holds.

The stack assumes every user-owned cell has a [lock whose signature binds the whole transaction](https://github.com/ickb/contracts/blob/master/ICKB-Audit-Report.md#authorization-boundary), as standard wallets do. A delegated-signature integration, where a signature covers only part of a transaction, needs its own check.

## Composing with other actions

The build takes no cells from the caller. So an app composes a conversion with its own actions in separate transactions, each committed before the next is built. A conversion yields nothing spendable in its own transaction anyway: an order waits for its fill, a withdrawal for its claim. The cost is one more transaction to use what a conversion yields. Reopen when an app is blocked, not merely slowed.

## Amount zero

An amount of zero builds the collection alone. `state.hasCollectable` says beforehand whether there's anything to collect; with nothing, the build returns `nothing-to-collect` rather than a transaction that would only compact the account. A negative amount throws, as does a direction other than the two.

## Failures

Each failure is a value with its `reason`:

- `nothing-to-collect`, at an amount of zero;
- `insufficient-ckb` or `insufficient-ickb`: more than the balance;
- `exceeds-one-transaction`: an iCKB amount within the balance but past `ickbConvertible` ([limits of one transaction](transaction_limits.md));
- `exceeds-buy-limit`: a CKB amount past what the next buy takes; Max, `ckbConvertible`, stops there and names the most that builds ([the buy limit](transaction_completion.md#the-buy-limit));
- `amount-too-small`, with the `minimum` that works;
- `insufficient-capacity`: not enough spare CKB for the cells and the fee, the CCC error as its `cause`; a sale can meet it at the iCKB Max ([Max](projection.md#max));
- `inputs-pending`: an input is spent by a send not yet committed; build again once it settles. The commit checks again before the wallet prompt and can end the same way ([the client cache](signing_and_broadcast.md#the-client-cache)).
