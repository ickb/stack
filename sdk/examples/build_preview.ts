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
