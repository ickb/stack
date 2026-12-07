import { describe, expect, it } from "vitest";
import { greatestBoundedFractionAtMost } from "../../src/order/conversion.ts";

describe("greatestBoundedFractionAtMost", () => {
  it.each([
    [0n, 7n, 5n, 0n, 1n],
    [2n, 3n, 5n, 2n, 3n],
    [8n, 12n, 5n, 2n, 3n],
    [7n, 3n, 1n, 1n, 1n],
    [1n, 7n, 5n, 0n, 1n],
    [3n, 7n, 5n, 2n, 5n],
    [12n, 5n, 10n, 7n, 3n],
    [5n, 12n, 10n, 2n, 5n],
    [7n, 5n, 3n, 1n, 1n],
  ])("returns %s/%s within %s as %s/%s", (n, d, m, p, q) => {
    expect(greatestBoundedFractionAtMost(n, d, m)).toEqual({
      numerator: p,
      denominator: q,
    });
  });
});
