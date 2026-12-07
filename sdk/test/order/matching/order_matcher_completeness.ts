/**
 * Completeness of the order matcher against brute force over the contract oracle: on small
 * orders, every payment takes at least as much as the best output the contract accepts for
 * it, and a matcher exists whenever some accepted output gains past the mining fee.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { oracleFills } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Info } from "../../../src/order/info.ts";
import { OrderMatcher } from "../../../src/order/matcher.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { resolvedOrderGroup } from "./support/order_match_helpers.ts";
import { adjudicate, oracleInfoFrom, orderWith } from "./support/order_oracle_helpers.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
const runs = {
  numRuns: 300,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
};

// Small enough that every payment and take is tried; the minimum match, up to 2^5, then
// often exceeds what is left, so orders that can only be completed come up too.
const scaleArb = fc.bigInt({ min: 1n, max: 4n });
const amountArb = fc.bigInt({ min: 0n, max: 20n });

const caseArb = fc.record({
  isCkb2Udt: fc.boolean(),
  ckbScale: scaleArb,
  udtScale: scaleArb,
  ckbMinMatchLog: fc.integer({ min: 0, max: 5 }),
  ckbUnoccupied: amountArb,
  udtValue: amountArb,
  fee: fc.bigInt({ min: 0n, max: 3n }),
});

describe("order matcher versus brute force over the contract", () => {
  it("takes at least the contract's best for every payment, and exists when that gains", () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const ratio = Ratio.from({ ckbScale: c.ckbScale, udtScale: c.udtScale });
        const info = Info.from({
          ckbToUdt: c.isCkb2Udt ? ratio : Ratio.empty(),
          udtToCkb: c.isCkb2Udt ? Ratio.empty() : ratio,
          ckbMinMatchLog: c.ckbMinMatchLog,
        });
        const order = orderWith({
          info,
          ckbUnoccupied: c.ckbUnoccupied,
          udtValue: c.udtValue,
        });
        const fills = oracleFills(
          {
            ckb: order.ckbValue,
            udt: order.udtValue,
            ckbUnoccupied: order.ckbUnoccupied,
          },
          oracleInfoFrom(info),
          c.isCkb2Udt,
          // Past any completion these amounts allow: 20 at a ratio of 4.
          100n,
        );
        const matcher = OrderMatcher.from(resolvedOrderGroup(order), c.isCkb2Udt, c.fee);
        // A buyer's fill pays its fee out of the CKB it gives; a seller's brings CKB in.
        const margin = c.isCkb2Udt ? c.fee : 0n;
        const gaining = fills.filter((fill) => fill.take > margin);
        expect(matcher === undefined ? gaining : []).toEqual([]);
        if (matcher === undefined) {
          return;
        }
        for (const { payment, take } of [...fills, ...overpaid(fills)]) {
          const match = matcher.match(payment);
          const [taken, paid] = c.isCkb2Udt
            ? [match.ckbDelta, -match.udtDelta]
            : [match.udtDelta, -match.ckbDelta];
          expect(adjudicate(order, match)).toEqual(match.partials.map(() => "ok"));
          expect(paid).toBeLessThanOrEqual(payment);
          expect(taken).toBeGreaterThanOrEqual(take);
        }
      }),
      runs,
    );
  });
});

/** One payment past the completion, which the matcher must clamp to the completion. */
function overpaid(
  fills: ReturnType<typeof oracleFills>,
): Array<{ payment: bigint; take: bigint }> {
  const last = fills.at(-1);
  return last?.completes === true
    ? [{ payment: last.payment + 1n, take: last.take }]
    : [];
}
