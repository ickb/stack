import { ccc } from "@ckb-ccc/ccc";
import { groupDigits } from "../shared/figures.ts";
import type { SendableTx, TxInfo } from "../shared/utils.ts";
import { noCollectionMessage, noRequestMessage } from "./transaction.ts";

/** What the action section knows beside the preview itself. */
export interface ActionFlags {
  readonly amount: bigint | undefined;
  readonly amountError: string;
  readonly failure: string;
  readonly confirmation: string;
  readonly hasCollectable: boolean;
  /**
   * A withdrawal or order stays after the next collection: the intent line says so. Either
   * holds CKB, so the SDK's `ckbConverting` above zero tells.
   */
  readonly hasConverting: boolean;
  /** An attempt is under way and shows its own message. */
  readonly isFrozen: boolean;
  readonly isStateFetching: boolean;
  /** The preview for the typed amount is being built, or its amount is still settling. */
  readonly isPreviewPreparing: boolean;
  readonly message: string;
  readonly unavailableMessage: string;
}

/** Resolves the status message shown beside the conversion action button. */
export function actionMessage(preview: TxInfo | undefined, flags: ActionFlags): string {
  const { amount, amountError, failure } = flags;
  if (failure !== "") {
    return failureMessage(failure);
  }

  if (flags.confirmation !== "") {
    return flags.confirmation;
  }

  if (flags.isFrozen) {
    return flags.message;
  }

  if (amount === undefined) {
    return amountError === ""
      ? "Finish entering the amount."
      : failureMessage(amountError);
  }

  if (flags.isStateFetching) {
    return "Refreshing iCKB data...";
  }

  if (flags.isPreviewPreparing) {
    return "Preparing preview...";
  }

  return previewMessage(preview, flags, flags.unavailableMessage);
}

function previewMessage(
  preview: TxInfo | undefined,
  {
    hasCollectable,
    hasConverting,
  }: Pick<ActionFlags, "hasCollectable" | "hasConverting">,
  unavailableMessage: string,
): string {
  if (preview === undefined) {
    return unavailableMessage;
  }
  if (!preview.ok) {
    // The preview lags the typed amount by the settle delay, so an availability error is
    // worded for the amount on screen, not the one the preview was built for.
    return isAvailabilityMessage(preview.error)
      ? unavailableMessage
      : failureMessage(preview.error);
  }
  return transactionIntentMessage(preview, hasCollectable, hasConverting);
}

export function transactionIntentMessage(
  txInfo: SendableTx,
  hasCollectable: boolean,
  hasConverting: boolean,
): string {
  // The button reads the same whether a position stays or not, and the balance row alone was
  // missed, so the collect-only line names which case this is.
  if (txInfo.conversionKind === "collect-only") {
    return hasConverting
      ? "Collects what is ready, the rest keeps converting."
      : "Collects everything that was converting.";
  }
  return [
    conversionIntentText(txInfo.conversionKind),
    cellSpaceText(txInfo.cellSpace),
    collectableNotice(hasCollectable),
  ]
    .filter((text) => text !== "")
    .join(" ");
}

/**
 * A failure as the status line shows it, after a warning sign. U+FE0E asks for the sign's
 * text glyph, in the line's own colour: the emoji form was a yellow tile off the palette.
 */
export function failureMessage(failure: string): string {
  return `⚠\u{FE0E} ${failure}`;
}

function isAvailabilityMessage(message: string): boolean {
  return message === noCollectionMessage || message === noRequestMessage;
}

/**
 * The balance rows count a conversion's cells with its amount, so a 2,000 CKB order read
 * 2,295 CKB converting and then 295 CKB collectable (a direct part's receipt is collectable
 * at once); this names that part before signing.
 */
function cellSpaceText(cellSpace: bigint): string {
  return `Includes ${groupDigits(ccc.fixedPointToString(cellSpace))} CKB of cell space, returned when collected.`;
}

function collectableNotice(hasCollectable: boolean): string {
  if (hasCollectable) {
    return "Also collects converted funds.";
  }

  return "";
}

export function conversionIntentText(
  kind: Exclude<NonNullable<SendableTx["conversionKind"]>, "collect-only">,
): string {
  // What the signed transaction does, in the user's terms. "Below" is the "Ready:" line,
  // the latest of this conversion's estimate and the converting positions' dates, so the
  // mixed case points at it for both parts and no sentence calls it one part's date.
  const intent: Record<
    Exclude<NonNullable<SendableTx["conversionKind"]>, "collect-only">,
    string
  > = {
    order: "Converts when a bot fills it, estimated below.",
    "direct-plus-order":
      "Part converts at a fixed time, the rest when a bot fills it, estimated below.",
  };

  return intent[kind];
}

export function actionLabel(amount: bigint | undefined, hasCollectable: boolean): string {
  if (amount === 0n && hasCollectable) {
    return "collect converted funds";
  }

  return "request conversion";
}

export function unavailableConversionMessage(amount: bigint): string {
  if (amount > 0n) {
    return noRequestMessage;
  }

  return noCollectionMessage;
}

const relativeTime = new Intl.RelativeTimeFormat("en-US");

/** A date the "Ready:" label weighs: a converting position's, or the previewed conversion's. */
export interface Converting {
  readonly readyAt: Date;
  readonly isLate?: boolean;
}

/**
 * Completes the "Ready:" label. With nothing converting, "collectable". While the latest
 * date is ahead, the time left, from `now`: the dates stay put across reads, so the label
 * counts down. Past it, "taking longer than usual" while an order is late, else "any
 * moment".
 */
export function readyLabel(converting: readonly Converting[], now: number): string {
  if (converting.length === 0) {
    return "collectable";
  }
  const remaining = Math.max(...converting.map(({ readyAt }) => readyAt.getTime())) - now;
  if (remaining <= 0) {
    return converting.some(({ isLate }) => isLate === true)
      ? "taking longer than usual"
      : "any moment";
  }

  const minute = 60_000;
  if (remaining <= 90 * minute) {
    return inUnits(remaining, minute, "minute");
  }

  const hour = 60 * minute;
  const day = 24 * hour;
  if (remaining <= day) {
    return inUnits(remaining, hour, "hour");
  }

  return inUnits(remaining, day, "day");
}

/** `remaining` milliseconds in whole units of `size`, rounded up. */
function inUnits(
  remaining: number,
  size: number,
  unit: Intl.RelativeTimeFormatUnit,
): string {
  return relativeTime.format(Math.ceil(remaining / size), unit);
}
