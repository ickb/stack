import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rateChartView } from "../../src/chart/model.ts";

const sampledMainnetTipDate = new Date("2026-06-07T18:43:08.091Z");
const oneIckbWorthTitle = "1 iCKB worth over time";

// The curve ends at the clock, so the clock is pinned.
beforeEach(() => {
  vi.useFakeTimers({ now: sampledMainnetTipDate });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("rateChartView", () => {
  it("charts the active conversion direction", () => {
    expect(view(100000000n, true).title).toBe("1 CKB worth over time:");
    expect(view(100000000n, false).title).toBe(`${oneIckbWorthTitle}:`);
  });

  it("keeps the caption amount in the ticks' compact style", () => {
    expect(view(12200000000n, false).title).toBe("122 iCKB worth over time:");
    expect(view(1233400000n, false).title).toBe("12.3 iCKB worth over time:");
    expect(view(100000000000n, false).title).toBe("1K iCKB worth over time:");
    expect(view(123456789000000n, false).title).toBe("1.23M iCKB worth over time:");
    expect(view(123456789n, false).title).toBe("1.23 iCKB worth over time:");
    expect(view(100000000n, true).description).toContain("0.84 iCKB");
    expect(view(100000000n, true).description).not.toContain("0.835");
  });

  it("labels a flat curve once", () => {
    // A day after testnet genesis the rate has not moved past the labels' rounding.
    vi.setSystemTime(new Date("2020-05-13T09:37:10Z"));

    expect(
      rateChartView({ amount: 100000000n, chain: "testnet", isCkb2Udt: false }).gridMarks,
    ).toMatchObject([{ label: "1 CKB" }]);
  });

  it("describes the visible direction", () => {
    expect(view(100000000n, true).caption).toBe(
      "iCKB earns Nervos DAO compensation, so 1 CKB buys a little less iCKB every day.",
    );
    expect(view(100000000n, false).caption).toBe(
      "iCKB earns Nervos DAO compensation, so 1 iCKB is worth a little more CKB every day.",
    );
  });
});

function view(amount: bigint, isCkb2Udt: boolean): ReturnType<typeof rateChartView> {
  return rateChartView({
    amount,
    chain: "mainnet",
    isCkb2Udt,
  });
}
