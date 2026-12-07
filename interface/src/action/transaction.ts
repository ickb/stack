import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import type { TxInfo, WalletConfig } from "../shared/utils.ts";

export const noCollectionMessage = "Nothing to collect yet";
export const inputsPendingMessage = "Another transaction is confirming";
const conversionFailureMessages: Record<
  Exclude<
    Extract<ickb.ConversionTransactionResult, { ok: false }>["reason"],
    "amount-too-small" | "exceeds-buy-limit"
  >,
  string
> = {
  // This screen offers a collection at an empty amount whether or not there is one.
  "nothing-to-collect": noCollectionMessage,
  "insufficient-ckb": "More CKB than you have",
  "insufficient-ickb": "More iCKB than you have",
  "exceeds-one-transaction": "More than one transaction can convert",
  // Completion fails past the SDK's pre-check when the change cells, an order's master cell
  // or the fee do not fit: the amount was within the balance, so the message names what ran
  // out. It never says to lower the amount: at the displayed minimum there is nothing to
  // lower, an iCKB-to-CKB order's cells cost the same at any amount.
  "insufficient-capacity": "Not enough spare CKB for the cells and the network fee",
  // A send not yet confirmed, this app's or another's through the same CCC client, spends
  // an input: the amount is not the problem, so the message names no amount. It asks for no
  // retry either: the state poll rebuilds the preview once that send settles.
  "inputs-pending": inputsPendingMessage,
};

/**
 * Builds a non-broadcast transaction preview for one conversion request.
 *
 * @returns The transaction to sign, or the message to show when the SDK refuses one. An
 * error the SDK throws reaches the caller: the preview query fails, an attempt reports it.
 */
export async function buildTransactionPreview(
  state: ickb.State,
  isCkb2Udt: boolean,
  amount: bigint,
  walletConfig: WalletConfig,
): Promise<TxInfo> {
  const result = await ickb.buildConversionTransaction(
    walletConfig.signer,
    state,
    isCkb2Udt ? "ckb-to-ickb" : "ickb-to-ckb",
    amount,
  );
  if (!result.ok) {
    return {
      ok: false,
      error: conversionFailureMessage(result, isCkb2Udt, state.ckbConvertible),
      reason: result.reason,
    };
  }

  // The SDK returns the transaction completed and funded; only signing remains.
  return result;
}

function conversionFailureMessage(
  failure: Extract<ickb.ConversionTransactionResult, { ok: false }>,
  isCkb2Udt: boolean,
  ckbMax: bigint,
): string {
  if (failure.reason === "amount-too-small") {
    return `Enter at least ${ccc.fixedPointToString(roundToTwoDigits(failure.minimum, true))} ${isCkb2Udt ? "CKB" : "iCKB"}`;
  }
  if (failure.reason === "exceeds-buy-limit") {
    // Max stops at the buy limit and always builds, so it names the bound. At zero, the
    // wallet's own buys still filling take the whole limit, and only their fills free it.
    const most = roundToTwoDigits(ckbMax, false);
    return most > 0n
      ? `Enter at most ${ccc.fixedPointToString(most)} CKB`
      : "Wait for a bot to fill your converting CKB";
  }

  return conversionFailureMessages[failure.reason];
}

/**
 * Rounds to two significant digits, up for a minimum and down for a maximum, so the bound
 * reads as a round figure and still holds.
 */
function roundToTwoDigits(amount: bigint, up: boolean): bigint {
  // Two digits or fewer need no rounding: a unit of one.
  const unit = 10n ** BigInt(Math.max(amount.toString().length - 2, 0));
  return ((amount + (up ? unit - 1n : 0n)) / unit) * unit;
}
