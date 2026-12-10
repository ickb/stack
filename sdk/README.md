# iCKB SDK

<!-- Links into the repository are master URLs: npm ships this README without the files it links to. -->

[![npm version](https://img.shields.io/npm/v/@ickb/sdk?logo=npm)](https://www.npmjs.com/package/@ickb/sdk)
[![Socket score](https://badge.socket.dev/npm/package/@ickb/sdk)](https://socket.dev/npm/package/@ickb/sdk)
[![CI status](https://github.com/ickb/stack/actions/workflows/ci.yaml/badge.svg?branch=master)](https://github.com/ickb/stack/actions/workflows/ci.yaml)
[![Coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen?logo=vitest)](https://github.com/ickb/stack/blob/master/scripts/docs/coverage.md)
[![Mutation score: 100%](https://img.shields.io/badge/mutation_score-100%25-brightgreen)](https://github.com/ickb/stack/blob/master/scripts/docs/mutation_testing.md)

Turn CKB into iCKB and back, in a few lines of TypeScript on [CCC](https://github.com/ckb-devrel/ccc)!!

iCKB is CKB locked in the Nervos DAO, as a token you can hold and move. It keeps earning the DAO compensation the whole time. Turn it back into CKB whenever you want! `@ickb/sdk` reads the account, plans the most direct conversion, then builds, funds and checks the transaction before it goes out.

## How it works

A conversion never pays out in its own transaction. It converts first, then a later transaction collects what's ready. Every conversion places an order. A sale also withdraws directly where it can:

- **Direct:** iCKB to CKB withdraws a pool deposit close to its claim, so the CKB arrives at that claim date. CKB to iCKB never goes direct: the bot deposits for it, one cap per turn, keeping the pool maturities spread out ([buys are orders](https://github.com/ickb/stack/blob/master/sdk/docs/transaction_completion.md#buys-are-orders)).
- **Order:** a limit order the bot fills, often within minutes, as long as it holds the other side. The [bot](https://github.com/ickb/stack/blob/master/sdk/node/README.md) fills orders from its own inventory, keeping iCKB liquid. A buy is an order alone, so it needs a running bot; a direct withdrawal doesn't.

Every transaction also collects what's ready: receipts, matured withdrawals and orders the bot won't fill.

Three things an app must get right:

- **Handle every outcome:** each comes back as a value with its `reason`, so one exhaustive `switch` is the whole error handling.
- **Pass states back whole:** a deep copy loses what the SDK needs ([reading the state](https://github.com/ickb/stack/blob/master/sdk/docs/state_read.md#pass-it-back-whole)).
- **Mind the client cache:** a rejected conversion clears it, so mark your own pending sends again ([the client cache](https://github.com/ickb/stack/blob/master/sdk/docs/signing_and_broadcast.md#the-client-cache)).

## Use iCKB as a token

iCKB is a plain xUDT, so an app can hold it, price in it, accept it next to CKB or pay with it like any other xUDT, no conversion needed. Most apps need nothing more, so converting is the last thing to reach for.

Its type script is `ickb.UDT`, the same on mainnet and testnet. A transaction that spends or creates it needs the xUDT code as a cell dep, which `await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.XUdt)` adds. The CCC `tx.completeInputsByUdt(signer, ickb.UDT)` gathers the inputs.

Whatever an app shows of iCKB, it names with the [words to show users](https://github.com/ickb/stack/blob/master/sdk/docs/terminology.md), so users meet the same terms in every app.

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
export const clientOwner = ccc.ClientPublicTestnet.open({
  cache: new ccc.ClientCacheMemory(...ickb.CACHE_SIZES),
});
export const client = clientOwner.value;
```

The owner holds the connections: once done, `await clientOwner.dispose()` closes them, so a Node script can exit.

## Convert

One read gives the whole picture: balances, Max (the most a conversion can always take, a sale given CKB for its cells and fee), every ongoing conversion, the pool and the DAO rate, all plain fields. Then quote, build and commit, which signs, sends and watches it to its outcome:

```ts
import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function convertMax(signer: ccc.Signer): Promise<void> {
  const direction = "ckb-to-ickb";
  const state = await ickb.readState(signer);
  const amount = state.ckbConvertible; // Max: the most CKB this wallet can buy now
  console.log("Max:", ccc.fixedPointToString(amount), "CKB");
  console.log("APY:", state.apyPercent.toFixed(2), "%");

  const quote = ickb.quoteConversion(state.exchangeRatio, direction, amount);
  if (!quote.ok) {
    console.log(failureMessage(quote, direction, amount));
    return;
  }
  console.log("You get:", ccc.fixedPointToString(quote.convertedAmount), "iCKB");

  const built = await ickb.buildConversionTransaction(signer, state, direction, amount);
  if (!built.ok) {
    console.log(failureMessage(built, direction, amount));
    return;
  }

  // One step at a time until the last; a break stops watching, not the transaction.
  for await (const step of ickb.commitTransaction(signer, built)) {
    const { txHash, cause } = step;
    const outcome = step.ok ? step.status : step.reason;
    switch (outcome) {
      case "sent":
      case "pending":
        // A cause is a broadcast or a read that failed. The commit retries by itself and
        // the transaction may still confirm, so the cause is logged and the user still waits.
        if (cause !== undefined) {
          console.error(cause);
        }
        if (outcome === "sent") {
          console.log(`Transaction ${txHash} sent. Waiting for confirmation...`);
        }
        break;
      case "committed":
        console.log(`Transaction ${txHash} confirmed. Converting.`);
        break;
      case "inputs-pending":
        console.log("Waiting for your previous transaction..."); // build again once it settles
        break;
      case "not-signed":
        console.log("Not signed:", cause?.message); // offer to sign again
        break;
      case "expired":
        console.log(
          "Signing took too long. No transaction was sent. Check the new figures and try again.",
        );
        break;
      case "abandoned":
        console.log(
          `Transaction ${txHash} wasn't accepted by the network in time. It may still confirm: check it before trying again.`,
        );
        break;
      case "rejected":
        // The cause, if any, is a sentence of its own, as it came.
        console.log(`Transaction ${txHash} rejected.`, cause?.message ?? "");
        break;
      default:
        unhandled(outcome);
    }
  }
}

type Failure =
  | Extract<ickb.QuoteConversionResult, { ok: false }>
  | Extract<ickb.ConversionTransactionResult, { ok: false }>;

// The words to show users (sdk/docs/terminology.md); `max` is the CKB Max, ckbConvertible.
function failureMessage(
  failure: Failure,
  direction: ickb.ConversionDirection,
  max: bigint,
): string {
  switch (failure.reason) {
    case "unrepresentable":
      return "No order can express this amount";
    case "amount-too-small": {
      const unit = direction === "ckb-to-ickb" ? "CKB" : "iCKB";
      return `Enter at least ${ccc.fixedPointToString(failure.minimum)} ${unit}`;
    }
    case "nothing-to-collect":
      return "Nothing to collect yet";
    case "insufficient-ckb":
      return "More CKB than you have";
    case "insufficient-ickb":
      return "More iCKB than you have";
    case "exceeds-one-transaction":
      return "Too much for one transaction";
    case "exceeds-buy-limit":
      return max > 0n
        ? `Enter at most ${ccc.fixedPointToString(max)} CKB`
        : "Wait for a bot to fill your converting CKB";
    case "insufficient-capacity":
      return "Not enough CKB left for the fee and cell space";
    case "inputs-pending":
      return "Waiting for your previous transaction...";
    default:
      return unhandled(failure);
  }
}

// An outcome a later SDK adds fails to compile here, rather than going unhandled.
function unhandled(outcome: never): never {
  throw new Error("Unhandled outcome", { cause: outcome });
}
```

Every call takes what it reads from first, the signer then the state. A quote fails only as `unrepresentable`, an amount no order can express (zero included). [What a build returns](https://github.com/ickb/stack/blob/master/sdk/docs/build_result.md#failures) lists the build failures. Of the commit steps, [before the send](https://github.com/ickb/stack/blob/master/sdk/docs/signing_and_broadcast.md#before-the-send) lists `inputs-pending`, `not-signed` and `expired`, [after the send](https://github.com/ickb/stack/blob/master/sdk/docs/signing_and_broadcast.md#after-the-send) `sent` and [confirmation](https://github.com/ickb/stack/blob/master/sdk/docs/confirmation.md#each-step) the rest.

An amount of zero collects what's ready without converting anything new: `state.hasCollectable` says whether there's anything. A collect skips the quote, which has nothing to convert. It builds with amount `0n` directly.

## Balances

Each balance comes in three parts, for CKB and iCKB alike:

- `ckbNative` is in the wallet;
- `ckbCollectable` is ready now, brought into the wallet by the next transactions or an amount of zero;
- `ckbConverting` is still converting.

Their [words on screen](https://github.com/ickb/stack/blob/master/sdk/docs/terminology.md) are "in wallet", "collectable" and "converting". The cells of a conversion hold some CKB beyond its amount, its [cell space](https://github.com/ickb/stack/blob/master/sdk/docs/projection.md#cell-space), which collecting returns. `cellSpaceCollectable` is that part of `ckbCollectable`, so a collect screen can show it apart. Max, `ckbConvertible` or `ickbConvertible`, is at most native plus collectable: one transaction takes its share of the cells. The CKB Max also sets aside its cells and fee and stops at what [the next buy takes](https://github.com/ickb/stack/blob/master/sdk/docs/transaction_completion.md#the-buy-limit); the iCKB Max doesn't, so a sale also needs [spare CKB](https://github.com/ickb/stack/blob/master/sdk/docs/projection.md#max).

## Positions and history

Every ongoing conversion is one position: its direction, the amount put in, an estimated progress and when it's ready. Each one leaves once all of it is collected. The history spans every address the [state read](https://github.com/ickb/stack/blob/master/sdk/docs/state_read.md#the-read) scans, one entry per conversion:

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

  // Newest first, across the account's addresses; a break stops the reads.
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

The `collectable` of a position says how much of it can be collected now, an amount of zero included: `"none"`, `"some"` or `"all"`. Collecting takes what can be, the rest stays; what one transaction can't take, a later one does.

To show the time of a position, `createdAt` is when it was requested. Until all of it is collectable it has a `readyAt`, the expected date of its last part. Count down to it from the clock, as `readyText` does: the date stays put from one read to the next. Once it has passed, the funds come back any moment, or take longer than usual while `isLate` says the bot has left an order sitting.

To chart why iCKB is worth holding, `ickb.worthCurve("mainnet")` gives 36 points `{ time, ckbPerIckb }` from genesis to now: what one iCKB was worth in CKB, one to one at genesis. It reads nothing, since it follows the DAO rate over the issuance schedule of CKB. It's made for display.

## Good to know

- **Nodes aren't trusted:** every header and transaction the SDK reads is checked against its hash. The send checks the inputs, the body and the fee before anything goes out.
- **Throws are bugs:** a node that can't answer, an answer that fails a check, or misuse such as a negative amount.

The [docs](https://github.com/ickb/stack/blob/master/sdk/docs/README.md) explain how each part works and why.

## Licensing

This source code, crafted with care by [Phroi](https://phroi.com/), is freely available on [GitHub](https://github.com/ickb/stack/tree/master/sdk) and released under the [MIT License](https://github.com/ickb/stack/blob/master/LICENSE).
