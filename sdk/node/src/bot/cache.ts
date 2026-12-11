import { ccc } from "@ckb-ccc/core";

/**
 * The bot's client cache: CCC's memory cache, keeping no pending marks. The bot rebuilds over
 * its own pending send as its fee bump, which the commit's pre-sign check would refuse while
 * that send's inputs stay marked. CCC then no longer skips those inputs, which the bot reads
 * through the SDK's scans anyway (sdk/node/docs/loop.md#the-warm-cache).
 */
export class BotCache extends ccc.ClientCacheMemory {
  // Takes CCC's out points and drops them; a method with fewer parameters still overrides.
  public override async markUnusable(): Promise<void> {
    // Nothing to keep, on purpose: see the class comment.
  }
}
