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
    console.log("Can't quote:", failureMessage(quote, direction));
    return;
  }
  console.log("You get:", ccc.fixedPointToString(quote.convertedAmount), "iCKB");

  const built = await ickb.buildConversionTransaction(signer, state, direction, amount);
  if (!built.ok) {
    console.log("Can't build:", failureMessage(built, direction));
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
      case "inputs-pending":
        console.log("Another transaction is confirming; build again once it settles");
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

function failureMessage(failure: Failure, direction: ickb.ConversionDirection): string {
  switch (failure.reason) {
    case "unrepresentable":
      return "no order can express this amount";
    case "amount-too-small": {
      const unit = direction === "ckb-to-ickb" ? "CKB" : "iCKB";
      return `enter at least ${ccc.fixedPointToString(failure.minimum)} ${unit}`;
    }
    case "nothing-to-collect":
      return "nothing to collect yet";
    case "insufficient-ckb":
      return "more CKB than you have";
    case "insufficient-ickb":
      return "more iCKB than you have";
    case "exceeds-one-transaction":
      return "more than one transaction can convert; convert less";
    case "exceeds-buy-limit":
      return "more CKB than the next buy takes; Max is the most";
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
