import { describe, expect, it } from "vitest";
import { apyPercent } from "../../src/state.ts";
import { headerLike } from "../transaction/base/support/sdk_core_support.ts";

const AR = 10n ** 16n;
// One block's growth of a 2% year over 1,800-block epochs, six a day.
const GROWTH = 50_735_000n;

/** The nominal yearly percent of `growth` over one block of an epoch `length` blocks long. */
function nominal(growth: bigint, length: number): number {
  return (Number(growth) / Number(AR)) * length * 6 * 365 * 100;
}

describe("apyPercent", () => {
  it("is one block's growth of the accumulated rate times a year of blocks", () => {
    const parent = headerLike(1n, { dao: { c: 0n, ar: AR, s: 0n, u: 0n } });
    const live = headerLike(2n, {
      epoch: [100n, 5n, 1800n],
      dao: { c: 0n, ar: AR + GROWTH, s: 0n, u: 0n },
    });

    expect(apyPercent(live, parent)).toBeCloseTo(nominal(GROWTH, 1800), 9);
    expect(apyPercent(live, parent)).toBeCloseTo(2, 3);
  });
});
