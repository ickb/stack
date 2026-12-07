import { ccc } from "@ckb-ccc/core";
import { describe, expect, it } from "vitest";
import { ringSegments } from "../../src/conversion/withdrawal_ring.ts";
import { ICKB_DEPOSIT_CAP } from "../../src/udt.ts";
import { ringDeposit } from "./support/withdrawal_selection_support.ts";

// A count no candidate list here reaches, where the count is not under test.

describe("fitWithdrawalDeposits ring segments", () => {
  it("counts segments by pool value, so zero-value deposits add none", () => {
    const spam = Array.from({ length: 1000 }, (_, index) =>
      ringDeposit(0n, BigInt(index % 180), { key: `spam-${String(index)}` }),
    );
    const real = ringDeposit(2n * ICKB_DEPOSIT_CAP, 20n);

    expect(ringSegments([...spam, real])).toHaveLength(1);
    expect(ringSegments([])).toHaveLength(1);
  });

  it("doubles at most once when the bot fills the segments a doubling left empty", () => {
    // Two caps per segment, the most before the ring doubles. One more cap doubles it; filling
    // every segment the doubling left empty with a cap must not double it again.
    const cap = ICKB_DEPOSIT_CAP;
    const pool = [0n, 45n, 90n, 135n].flatMap((epoch) => [
      ringDeposit(cap, epoch, { key: `a-${String(epoch)}` }),
      ringDeposit(cap, epoch, { key: `b-${String(epoch)}` }),
    ]);
    const before = ringSegments(pool).length;

    pool.push(ringDeposit(cap, 1n, { key: "user" }));
    const doubled = ringSegments(pool);
    expect(doubled).toHaveLength(2 * before);

    for (const [index, segment] of doubled.entries()) {
      if (segment.deposits.length === 0) {
        const epoch = BigInt(Math.ceil((index * 180) / doubled.length));
        pool.push(ringDeposit(cap, epoch, { key: `fill-${String(index)}` }));
      }
    }
    const filled = ringSegments(pool);
    expect(filled).toHaveLength(doubled.length);
    expect(filled.every((segment) => segment.deposits.length > 0)).toBe(true);
  });

  it("rejects malformed epoch denominators", () => {
    const deposit = ringDeposit(1n, 1n);
    Object.assign(deposit, { claimEpoch: ccc.Epoch.from([1n, 0n, 0n]) });

    expect(() => ringSegments([deposit])).toThrow("Epoch denominator must be positive");
  });
});
