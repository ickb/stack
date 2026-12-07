import { ccc } from "@ckb-ccc/core";
import { StubClient } from "@ickb/testkit";
import { expect, it } from "vitest";
import { spendsPending } from "../../../src/build.ts";
import { BotCache } from "../../src/bot/cache.ts";

it("keeps no pending marks, so a rebuild over the bot's own pending send passes the pre-sign check", async () => {
  const sent = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: `0x${"11".repeat(32)}`, index: 0n } }],
  });
  const cache = new BotCache();
  // As the commit marks a send a node holds.
  await cache.markTransactions(sent);

  await expect(spendsPending(new StubClient({ cache }), sent)).resolves.toBe(false);
});
