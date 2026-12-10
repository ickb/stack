import { ccc } from "@ckb-ccc/ccc";
import type { ickb } from "@ickb/sdk";

/** The network the connector's client is on, as the app labels it. */
export type Chain = "mainnet" | "testnet";

/** Each chain's name as the app shows it. */
export const chainName: Record<Chain, string> = {
  mainnet: "Mainnet",
  testnet: "Testnet",
};

/** The explorer page at `path`, such as `address/ckb1...`, on `chain`'s explorer. */
export function explorerUrl(chain: Chain, path: string): string {
  return `https://${chain === "mainnet" ? "" : "testnet."}explorer.nervos.org/${path}`;
}

/** Chain-level resources shared before a wallet signer is selected. */
export interface RootConfig {
  /** The network of the connector's client. */
  chain: Chain;

  /** The connector's client, which reads the quote's tip. */
  cccClient: ccc.Client;
}

/** Wallet-bound resources required to preview and submit conversion transactions. */
export interface WalletConfig {
  /** The network of the signer's client. */
  chain: Chain;

  /** Connected CCC signer. */
  signer: ccc.Signer;

  /** Recommended address displayed as the wallet identity. */
  address: string;
}

/** A completed, funded transaction, the SDK's build result as it is: only signing remains. */
export type SendableTx = Readonly<
  Extract<ickb.ConversionTransactionResult, { ok: true }>
>;

/**
 * A transaction preview, or why there is none: the message to show, with the SDK's reason
 * when the SDK refused the build. A failure has no date of its own: what is already
 * converting is dated by the state it was built from.
 */
export type TxInfo =
  | SendableTx
  | Readonly<{
      ok: false;
      error: string;
      reason?: Extract<ickb.ConversionTransactionResult, { ok: false }>["reason"];
    }>;

/**
 * The main button's look, shared by every button that reads as an action. Small text below
 * sm: in a 360px phone's card, "collect converted funds" wrapped at the base size. Each
 * caller sets its own side padding, since stylesheet order, not class order, picks between two px utilities.
 */
export const buttonClass =
  "flex min-h-12 w-full cursor-pointer items-center justify-center rounded border-2 border-ickb-action text-center text-sm leading-relaxed font-bold tracking-wider text-ickb-action uppercase transition-colors duration-150 sm:text-base hover:bg-ickb-action/10 active:bg-ickb-action/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action disabled:cursor-default disabled:opacity-50";

/**
 * The app's label for the client's network: mainnet by its `ckb` address prefix, testnet
 * otherwise. A devnet reads as testnet; the SDK refuses a chain it has no deployment on.
 */
export function chainFromClient(client: ccc.Client): Chain {
  return client.addressPrefix === "ckb" ? "mainnet" : "testnet";
}

export function walletLabel(
  walletName: string | undefined,
  signerName: string | undefined,
): string {
  const name = [walletName, signerName].filter(Boolean).join(" ");
  if (name !== "") {
    return name;
  }

  return "Wallet";
}

export const CKB = ccc.One;
export const maxShannons = (1n << 64n) - 1n;

export type AmountInput =
  | Readonly<{ status: "valid"; amount: bigint; error: "" }>
  | Readonly<{ status: "invalid"; amount: undefined; error: string }>;

/**
 * The amount field's text as typed or pasted, kept to what an amount can be. NervDAO's rule
 * (its sanitizeNumericInput), adopted so both apps' fields take the same input: only digits
 * and the first dot stay, leading zeros go but the one before a dot, decimals past the 8th
 * are cut, and a leading dot gains a zero.
 */
export function sanitizeAmountText(raw: string): string {
  // ASCII digits only: `\d` never matches other scripts' digits, with or without `u`.
  const kept = raw.replaceAll(/[^\d.]/gu, "");
  const [
    // A split always has a first part, so the default only types it.
    // Stryker disable next-line StringLiteral: see above.
    whole = "",
    ...decimals
  ] = kept.split(".");
  const digits = whole.replace(/^0+(?=\d)/u, "");
  if (decimals.length === 0) {
    return digits;
  }
  return `${digits === "" ? "0" : digits}.${decimals.join("").slice(0, 8)}`;
}

/** The amount of a field text `sanitizeAmountText` kept; an empty field is zero. */
export function parseAmountInput(text: string): AmountInput {
  // CCC would drop a ninth decimal and take a sign; the field never keeps either.
  const amount = ccc.fixedPointFrom(text);
  if (amount > maxShannons) {
    return {
      status: "invalid",
      amount: undefined,
      error: "Amount too large",
    };
  }

  return { status: "valid", amount, error: "" };
}

export function clampShannons(amount: bigint): bigint {
  return ccc.numMin(amount, maxShannons);
}

/**
 * What a failure says, as it came: no classification and no matching of its words. An
 * Error shows its innermost cause that says something, then its own message, never a stack.
 */
export function errorMessageOf(error: unknown): string {
  return messageOf(error) ?? "Unknown error";
}

function messageOf(error: unknown): string | undefined {
  if (error instanceof Error) {
    // A wrapper says least: the SDK wraps a wallet's plain-object rejection as an Error whose
    // message may be "[object Object]", the rejection itself its cause. An empty message
    // would fall to JSON.stringify, which shows "{}" for an Error.
    return messageOf(error.cause) ?? (error.message === "" ? undefined : error.message);
  }

  if (typeof error === "string" && error !== "") {
    return error;
  }

  if (typeof error === "object" && error !== null) {
    // Wallet providers reject with plain objects such as {code: 4001, message: "..."}.
    if ("message" in error && typeof error.message === "string" && error.message !== "") {
      return error.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      // A cyclic or bigint-holding object: unknown, below.
    }
  }

  if (
    typeof error === "number" ||
    typeof error === "boolean" ||
    typeof error === "bigint"
  ) {
    return String(error);
  }

  return undefined;
}
