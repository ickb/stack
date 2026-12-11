import { ccc } from "@ckb-ccc/core";
import { describe, expect, it } from "vitest";
import { ringSegments } from "../../src/conversion/withdrawal_ring.ts";
import { ringDeposit } from "./support/withdrawal_selection_support.ts";

// A count no candidate list here reaches, where the count is not under test.

describe("fitWithdrawalDeposits ring segments", () => {
  it("rejects malformed epoch denominators", () => {
    const deposit = ringDeposit(1n, 1n);
    Object.assign(deposit, { claimEpoch: ccc.Epoch.from([1n, 0n, 0n]) });

    expect(() => ringSegments([deposit])).toThrow("Epoch denominator must be positive");
  });
});
