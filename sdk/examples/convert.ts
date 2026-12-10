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
