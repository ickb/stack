import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import type { TxInfo, WalletConfig } from "../shared/utils.ts";

export const noCollectionMessage = "Nothing to collect yet";
export const noRequestMessage = "No conversion request available for this amount";
// iCKB past Max but within the balance: only the share of one transaction binds there. On
// the CKB side Max also sets aside the cells and the fee every transaction pays again, so
// that gap isn't about the share and keeps its own message.
const tooBigForOneMessage = "More than one transaction can convert";

const conversionFailureMessages: Record<
  Exclude<
    Extract<ickb.ConversionTransactionResult, { ok: false }>["reason"],
    "amount-too-small"
  >,
  string
> = {
  "insufficient-ckb": "More CKB than you have",
  "insufficient-ickb": "More iCKB than you have",
  // Completion fails past the SDK's pre-check when the change cells, an order's master cell
  // or the fee do not fit: the amount was within the balance, so the message names what ran
  // out. It never says to lower the amount: at the displayed minimum there is nothing to
  // lower, an iCKB-to-CKB order's cells cost the same at any amount.
  "insufficient-capacity": "Not enough spare CKB for the cells and the network fee",
  // A send not yet confirmed, this app's or another's through the same CCC client, spends
  // an input: the amount is not the problem, so the message names no amount. It asks for no
  // retry either: the state poll rebuilds the preview once that send settles.
  "inputs-pending": "Another transaction is confirming",
};

/**
 * Builds a non-broadcast transaction preview for one conversion request.
 *
 * @returns A frozen TxInfo: the transaction to sign, or the error to show when the SDK
 * cannot produce one.
 */
export async function buildTransactionPreview(
  state: ickb.State,
  isCkb2Udt: boolean,
  amount: bigint,
  walletConfig: WalletConfig,
): Promise<TxInfo> {
  // The SDK refuses a collection with nothing to collect, which this screen offers anyway.
  if (amount === 0n && !state.hasCollectable) {
    return txInfoWithError(noCollectionMessage);
  }
  try {
    const result = await ickb.buildConversionTransaction(
      walletConfig.signer,
      state,
      isCkb2Udt ? "ckb-to-ickb" : "ickb-to-ckb",
      amount,
    );
    if (!result.ok) {
      return txInfoWithError(
        !isCkb2Udt &&
          result.reason !== "amount-too-small" &&
          result.reason !== "inputs-pending" &&
          state.ickbConvertible < amount &&
          amount <= state.ickbNative + state.ickbCollectable
          ? tooBigForOneMessage
          : conversionFailureMessage(result, isCkb2Udt),
      );
    }

    // The SDK returns the transaction completed and funded; only signing remains.
    return Object.freeze(result);
  } catch (error) {
    console.error(error);
    return txInfoWithError("Preview unavailable");
  }
}

function txInfoWithError(error: string): TxInfo {
  return Object.freeze({ ok: false, error });
}

function conversionFailureMessage(
  failure: Extract<ickb.ConversionTransactionResult, { ok: false }>,
  isCkb2Udt: boolean,
): string {
  if (failure.reason === "amount-too-small") {
    return `Enter at least ${ccc.fixedPointToString(roundUpToTwoDigits(failure.minimum))} ${isCkb2Udt ? "CKB" : "iCKB"}`;
  }

  return conversionFailureMessages[failure.reason];
}

/** Rounds up to two significant digits, so a minimum reads as a round figure and still holds. */
function roundUpToTwoDigits(amount: bigint): bigint {
  // Two digits or fewer need no rounding: a unit of one.
  const unit = 10n ** BigInt(Math.max(amount.toString().length - 2, 0));
  return ((amount + unit - 1n) / unit) * unit;
}
