import { afterEach, describe, expect, it, vi } from "vitest";
import { estimateIckbToCkbOrder } from "../../src/conversion/estimate.ts";
import { BOT_TURN_MS } from "../../src/conversion/maturity.ts";
import { CKB_MIN_MATCH_LOG_DEFAULT } from "../../src/order/info.ts";
import { headerLike, state } from "../transaction/base/support/sdk_core_support.ts";
import { ESTIMATE_SUITE, quote, sittingSeller } from "./support/estimate_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe(ESTIMATE_SUITE, () => {
  it("prices an order whose default fee clears the threshold at that fee, not the dust one", () => {
    const amounts = { ckbValue: 0n, udtValue: 10n ** 12n };
    const system = state();
    const base = quote(false, amounts, system);

    expect(estimateIckbToCkbOrder(amounts, system, [])).toMatchObject({
      ckbFee: base.ckbFee,
      info: base.info,
    });
  });

  it("dates a sell order even with a sitting seller and no pool", () => {
    // A fillable seller left on the book for over a turn: the bot has no CKB to give now,
    // so the order reads the pool's last claim date, here the tip (timestamp zero), plus a turn.
    const result = estimateIckbToCkbOrder(
      { ckbValue: 0n, udtValue: 1000000n },
      state({ orderBook: [sittingSeller(0n)], tip: headerLike(1n) }),
      [],
    );

    expect(result).toMatchObject({
      maturity: BOT_TURN_MS,
      info: { ckbMinMatchLog: CKB_MIN_MATCH_LOG_DEFAULT },
    });
  });
});
