import { describe, expect, it } from "vitest";
import {
  fitWithdrawalDeposits,
  sortByClaim,
} from "../../src/conversion/withdrawal_ring.ts";
import { readyDeposit } from "./support/withdrawal_selection_support.ts";

const MINUTE_MS = 60n * 1000n;

// A count no candidate list here reaches, where the count is not under test.
const NO_COUNT_CAP = Number.MAX_SAFE_INTEGER;

describe("fitWithdrawalDeposits greedy walk", () => {
  it("takes the candidates in the given order", () => {
    const earlier = readyDeposit(5n, 20n * MINUTE_MS);
    const later = readyDeposit(5n, 45n * MINUTE_MS);

    expect(fitWithdrawalDeposits([later, earlier], 5n, NO_COUNT_CAP)).toEqual([later]);
    expect(
      fitWithdrawalDeposits(sortByClaim([later, earlier]), 5n, NO_COUNT_CAP),
    ).toEqual([earlier]);
  });
});
