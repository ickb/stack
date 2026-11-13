import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function positionsAndHistory(signer: ccc.Signer): Promise<void> {
  const state = await ickb.readState(signer);
  // Each ongoing conversion once, newest first; progress and readyAt are estimates.
  for (const { direction, amount, progress, readyAt } of state.positions) {
    const done = `${(progress * 100).toFixed(0)}%`;
    const ready = new Date(Number(readyAt));
    console.log(direction, ccc.fixedPointToString(amount), done, "ready", ready);
  }

  // Newest first, across every address of the wallet; a break stops the reads.
  for await (const { timestamp, direction, amount } of ickb.readHistory(signer)) {
    console.log(new Date(Number(timestamp)), direction, ccc.fixedPointToString(amount));
  }
}
