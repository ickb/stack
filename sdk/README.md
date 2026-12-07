# iCKB SDK

[![npm version](https://img.shields.io/npm/v/@ickb/sdk?logo=npm)](https://www.npmjs.com/package/@ickb/sdk)
[![CI status](https://github.com/ickb/stack/actions/workflows/ci.yaml/badge.svg?branch=master)](https://github.com/ickb/stack/actions/workflows/ci.yaml)
[![Coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen?logo=vitest)](https://github.com/ickb/stack/blob/master/scripts/docs/coverage.md)
[![Mutation score: 100%](https://img.shields.io/badge/mutation_score-100%25-brightgreen)](https://github.com/ickb/stack/blob/master/scripts/docs/mutation_testing.md)

Turn CKB into iCKB and back, in a few lines of TypeScript on [CCC](https://github.com/ckb-devrel/ccc)!!

iCKB is CKB locked in the Nervos DAO, as a token you can hold and move. It keeps earning the DAO compensation the whole time. Turn it back into CKB whenever you want! `@ickb/sdk` reads the account, plans the most direct conversion, then builds, funds and checks the transaction before it goes out.

## How it works

A conversion goes one or both of two ways:

- **Direct:** CKB to iCKB is a DAO deposit into the iCKB pool. It gives a receipt, which your next transaction turns into iCKB. iCKB to CKB withdraws a pool deposit close to its claim, so the CKB arrives at that claim date.
- **Order:** a limit order the bot fills, often within minutes, as long as it holds the other side.

Every transaction also collects what's ready: receipts, matured withdrawals and orders the bot won't fill.

## Use iCKB as a token

iCKB is a plain xUDT, so an app can hold it, price in it, accept it next to CKB or pay with it like any other xUDT, no conversion needed. Its type script is `ickb.UDT`, the same on mainnet and testnet. A transaction that spends or creates it needs the xUDT code as a cell dep: CCC's known xUDT script carries it on both networks (its testnet cell holds the same binary, the `data1` code hash `ickb.UDT` names), so `await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.XUdt)` adds it, and CCC's `tx.completeInputsByUdt(signer, ickb.UDT)` gathers the inputs. Most apps need nothing more: a conversion never pays out in its own transaction, so converting is the last thing to reach for.

Whatever an app shows of iCKB, it names with the [words to show users](docs/terminology.md), so users meet the same terms in every app.

## Install

```sh
pnpm add @ickb/sdk @ckb-ccc/core
```

CCC is a peer dependency. The SDK targets ES2023: every supported Node, or Safari 16, Chrome 110, Firefox 115 and newer.

## Set up a client

No SDK instance, no chain to pick: the SDK follows the client of the signer.

```ts
import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

// A bigger cache than the CCC default: the pool and the order book span many blocks.
export const client = ccc.ClientPublicTestnet.open({
  cache: new ccc.ClientCacheMemory(...ickb.CACHE_SIZES),
}).value;
```

## Convert

One read gives the whole picture: balances, Max, every ongoing conversion, the pool and the DAO rate, all plain fields. Then quote, build and commit, which signs, sends and watches it to its outcome:

```ts
import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function convertMax(signer: ccc.Signer): Promise<void> {
  const direction = "ckb-to-ickb";
  const state = await ickb.readState(signer);
  const amount = state.ckbConvertible; // the most CKB one transaction can convert
  console.log("Max:", ccc.fixedPointToString(amount), "CKB");
  console.log("APY:", state.apyPercent.toFixed(2), "%");

  const quote = ickb.quoteConversion(state.exchangeRatio, direction, amount);
  if (!quote.ok) {
    console.log("Can't quote:", failureMessage(quote));
    return;
  }
  console.log("You get:", ccc.fixedPointToString(quote.convertedAmount), "iCKB");

  const built = await ickb.buildConversionTransaction(signer, state, direction, amount);
  if (!built.ok) {
    console.log("Can't build:", failureMessage(built));
    return;
  }

  // One step at a time until the last; a break stops watching, not the transaction.
  for await (const step of ickb.commitTransaction(signer, built)) {
    const { txHash, cause } = step;
    const outcome = step.ok ? step.status : step.reason;
    switch (outcome) {
      case "sent":
        console.log("Sent:", txHash);
        break;
      case "pending":
        // A read or a broadcast failed; the next step tries again.
        if (cause !== undefined) {
          console.log("Retrying:", cause.message);
        }
        break;
      case "committed":
        console.log("Committed:", txHash);
        break;
      case "not-signed":
        console.log("Not signed:", cause?.message); // offer to sign again
        break;
      case "expired":
        console.log("The withdrawal deadline came first, nothing was sent: build again");
        break;
      case "abandoned":
        console.log("Deadline passed, not sent again; it may still land");
        break;
      case "rejected":
        console.log("Rejected:", cause?.message ?? "the node gave no reason");
        break;
      default:
        unhandled(outcome);
    }
  }
}

type Failure =
  | Extract<ickb.QuoteConversionResult, { ok: false }>
  | Extract<ickb.ConversionTransactionResult, { ok: false }>;

function failureMessage(failure: Failure): string {
  switch (failure.reason) {
    case "unrepresentable":
      return "no order can express this amount";
    case "amount-too-small":
      return `enter at least ${ccc.fixedPointToString(failure.minimum)} CKB`;
    case "nothing-to-collect":
      return "nothing to collect yet";
    case "insufficient-ckb":
      return "more CKB than you have";
    case "insufficient-ickb":
      return "more iCKB than you have";
    case "exceeds-one-transaction":
      return "more than one transaction can convert; convert less";
    case "insufficient-capacity":
      return "not enough spare CKB for the cells and the network fee";
    case "inputs-pending":
      return "another transaction is confirming; try again shortly";
    default:
      return unhandled(failure);
  }
}

// An outcome a later SDK adds fails to compile here, rather than going unhandled.
function unhandled(outcome: never): never {
  throw new Error("Unhandled outcome", { cause: outcome });
}
```

Every call takes what it reads from first, the signer then the state. Pass a state or a build result as it was returned, or a spread of it: a deep copy, such as JSON or `structuredClone`, loses what the SDK needs ([reading the state](docs/state_read.md#public-fields-and-internals)). Every outcome an app should handle comes back as a value with its `reason`, so one exhaustive `switch` is the whole error handling:

- **quote:** `unrepresentable`, an amount no order can express (zero included).
- **build:** `nothing-to-collect` at an amount of zero, `insufficient-ckb`, `insufficient-ickb`, `exceeds-one-transaction` (an iCKB amount past `ickbConvertible`), `insufficient-capacity`, `amount-too-small` with the `minimum` that works, or `inputs-pending`, an input a send not yet committed spends (build again once it settles: [the client cache](docs/signing_and_broadcast.md#the-client-cache)).
- **commit:** a step per `next()`. `sent` once with the `txHash` (a `cause` is what the first send got instead of a clear acceptance, which the next step settles), then `pending` (a `cause` is a failed read or send being retried) until `committed`, or a last `ok: false` step: `not-signed` (offer to sign again), `expired` (nothing was sent: build again), `abandoned` (past the deadline and no longer sent, though it may still land) or `rejected` (its `cause` says why). A `break` stops watching, not the transaction ([confirmation](docs/confirmation.md)).

An amount of zero collects what's ready without converting anything new: `state.hasCollectable` says whether there's anything.

## Balances

Each balance comes in three parts, for CKB and iCKB alike: `ckbNative` is in the wallet, `ckbCollectable` is ready now, brought into the wallet by the next transaction or an amount of zero, and `ckbConverting` is still converting. Their [words on screen](docs/terminology.md) are "in wallet", "collectable" and "converting". `cellSpaceCollectable` is the part of `ckbCollectable` that only returns the [cell space](docs/projection.md#cell-space) a request took beside its amount, so a collect screen can show it apart from the converted funds. Max, `ckbConvertible` or `ickbConvertible`, is at most native plus collectable: one transaction takes its share of the cells, and CKB also pays for its cells and fee.

## Positions and history

Every ongoing conversion is one position: its direction, the amount put in, an estimated progress and when it's ready. Each one leaves once all of it is collected. The history spans every address of the wallet, one entry per conversion:

```ts
import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function positionsAndHistory(signer: ccc.Signer): Promise<void> {
  const state = await ickb.readState(signer);
  // Each ongoing conversion once, newest first; progress is an estimate.
  for (const position of state.positions) {
    const { direction, amount, progress } = position;
    const done = `${(progress * 100).toFixed(0)}%`;
    console.log(direction, ccc.fixedPointToString(amount), done, readyText(position));
  }

  // Newest first, across every address of the wallet; a break stops the reads.
  for await (const { createdAt, direction, amount } of ickb.readHistory(signer)) {
    console.log(createdAt, direction, ccc.fixedPointToString(amount));
  }
}

/** When a position's funds come back, counted from the clock so it counts down. */
function readyText(position: ickb.Position): string {
  if (position.collectable === "all") {
    return "collectable";
  }
  const minutes = Math.ceil((position.readyAt.getTime() - Date.now()) / 60_000);
  if (minutes > 0) {
    return `ready ${new Intl.RelativeTimeFormat("en").format(minutes, "minute")}`;
  }
  return position.isLate ? "taking longer than usual" : "ready any moment";
}
```

A position's `collectable` says how much of it can be collected now, an amount of zero included: `"none"`, `"some"` or `"all"`. Collecting takes what can be, the rest stays; what one transaction can't take, a later one does.

To show a position's time, `createdAt` is when it was requested. Until all of it is collectable it has a `readyAt`, the expected date of its last part. Count down to it from the clock, as `readyText` does: the date stays put from one read to the next. Once it has passed, the funds come back any moment, or take longer than usual while `isLate` says the bot has left an order sitting.

To chart why iCKB is worth holding, `ickb.worthCurve("mainnet")` gives 36 points `{ time, ckbPerIckb }` from genesis to now: what one iCKB was worth in CKB, one to one at genesis. It reads nothing: it follows the DAO rate of RFC 0023 over CKB's issuance schedule, within 0.04% of the real rate on mainnet, and it's made for display.

## Good to know

- **Nodes aren't trusted:** every header and transaction the SDK reads is checked against its hash. The send checks the inputs, the body and the fee before anything goes out.
- **Throws are bugs:** a node that can't answer, an answer that fails a check, or misuse such as a negative amount.
- **Every conversion has an order:** the most direct plan first, plus a limit order the bot fills for at least part of the amount, at a 0.01% fee.
- **Transactions tidy up:** each one also collects receipts, matured withdrawals and orders the bot won't fill. It always stays within what one transaction can carry.

The [docs](docs/README.md) explain how each part works and why.

## Licensing

This source code, crafted with care by [Phroi](https://phroi.com/), is freely available on [GitHub](https://github.com/ickb/stack/tree/master/sdk) and released under the [MIT License](../LICENSE).
