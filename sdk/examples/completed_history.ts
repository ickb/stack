import type { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

/** The newest completed conversions, up to `limit`. */
export async function completedConversions(
  signer: ccc.Signer,
  limit: number,
): Promise<ickb.HistoryEntry[]> {
  // Read the history right after the state it's filtered against.
  const state = await ickb.readState(signer);
  const ongoing = new Set(state.positions.map(({ txHash }) => txHash));
  const completed: ickb.HistoryEntry[] = [];
  for await (const entry of ickb.readHistory(signer)) {
    if (completed.length === limit) {
      break; // stops the reads
    }
    if (!ongoing.has(entry.txHash)) {
      completed.push(entry);
    }
  }
  return completed;
}
