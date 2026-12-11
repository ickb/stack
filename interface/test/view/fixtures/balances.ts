import type { ickb } from "@ickb/sdk";
import { state } from "../../action/fixtures/transaction.ts";

/** A state with the six displayed figures set; each Max is the native and collectable amount. */
export function balanceState(
  amounts: Pick<
    ickb.State,
    | "ckbNative"
    | "ickbNative"
    | "ckbCollectable"
    | "ickbCollectable"
    | "ckbConverting"
    | "ickbConverting"
  >,
): ickb.State {
  return state({
    ...amounts,
    ckbConvertible: amounts.ckbNative + amounts.ckbCollectable,
    ickbConvertible: amounts.ickbNative + amounts.ickbCollectable,
  });
}
