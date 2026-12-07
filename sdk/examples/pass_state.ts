import type { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function collectWithLabel(signer: ccc.Signer): Promise<void> {
  const state = await ickb.readState(signer);
  // A spread keeps what the SDK reads; structuredClone, JSON or a worker message drop it.
  const shown = { ...state, label: "My account" };
  const built = await ickb.buildConversionTransaction(signer, shown, "ckb-to-ickb", 0n);
  console.log(shown.label, built.ok ? built.conversionKind : built.reason);
}
