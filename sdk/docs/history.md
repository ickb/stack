# History

`readHistory(signer)` lists the conversions of the account across every address the [state read](state_read.md#the-read) scans, newest first: one `{ txHash, createdAt, direction, amount }` per conversion. It's an async generator, so a `for await` that breaks stops the reads, and a page of history costs only that page.

- **`createdAt`:** when the conversion was requested, its block time.
- **`amount`:** what the account put in, in the source unit, summed over the parts the transaction made: the withdrawal requests, or the direct deposits of an older buy, plus the order. It leaves out the [cell space](projection.md#cell-space).

A transaction holding parts of both directions is skipped: the SDK builds no such conversion, and an app couldn't label it.

## Completed conversions

The list includes the conversions still ongoing, which `state.positions` shows under the same `txHash`. To list only completed ones, skip those against the state the app draws its positions from, read right before:

```ts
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
```

The history then runs ahead of the state only by the gap between the two reads: a conversion committed in that gap shows as completed until the next state read. The history lists no collections, so a completed list is ordered by request.

## What it leaves out

The history lists conversions, not every movement of funds:

- **Fills:** the bot fills an order without touching the master of the user.
- **Collections and claims:** they only spend what the account holds.
- **Fees and transfers:** plain CKB or iCKB sent in or out aren't conversions.
- **Conversions without an order:** each is found through its order, so an early one made without an order isn't listed.

The list is for display ([node trust](node_trust.md#what-stays-display-only)).
