import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

export async function positionsAndHistory(signer: ccc.Signer): Promise<void> {
  const state = await ickb.readState(signer);
  // Each ongoing conversion once, newest first; progress is an estimate.
  for (const position of state.positions) {
    const { direction, amount, progress } = position;
    const done = `${(progress * 100).toFixed(0)}%`;
    console.log(direction, ccc.fixedPointToString(amount), done, readyText(position));
  }

  // Newest first, across every address of the wallet; a break stops the reads.
  for await (const { createdAt, direction, amount } of ickb.readHistory(signer)) {
    console.log(createdAt, direction, ccc.fixedPointToString(amount));
  }
}

/** When a position's funds come back, counted from the clock so it counts down. */
function readyText(position: ickb.Position): string {
  if (position.collectable === "all") {
    return "collectable";
  }
  const minutes = Math.ceil((position.readyAt.getTime() - Date.now()) / 60_000);
  if (minutes > 0) {
    return `ready ${new Intl.RelativeTimeFormat("en").format(minutes, "minute")}`;
  }
  return position.isLate ? "taking longer than usual" : "ready any moment";
}
