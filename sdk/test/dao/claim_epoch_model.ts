import { ccc } from "@ckb-ccc/core";
import { headerLike } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { depositAndTipArb, epochArb, type EpochTuple } from "./support/epoch_arbs.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 1000,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

// Reference model transcribed from deployed dao.c (ckb-system-scripts f25c5ae,
// calculate_dao_input_capacity): held epochs use the strict withdraw_fraction >
// deposit_fraction comparison, lock epochs round up to whole 180-epoch cycles, and the
// claim epoch keeps the deposit's fraction. The stack uses CCC's `calcDaoClaimEpoch` (the
// equality roll of ckb-ccc issue 514 is fixed in the pinned release); this suite pins the
// installed CCC against the deployed script on every run.
function daocMinimalSince(
  [dn, di, dl]: EpochTuple,
  [wn, wi, wl]: EpochTuple,
): EpochTuple {
  let depositedEpochs = wn - dn;
  if (wi * dl > di * wl) {
    depositedEpochs += 1n;
  }
  const lockEpochs = ((depositedEpochs + 179n) / 180n) * 180n;
  return [dn + lockEpochs, di, dl];
}

const LENGTHS = [1n, 3n, 7n, 1800n];
const OFFSETS = [0n, 1n, 179n, 180n, 359n, 360n, 361n, 540n];
const STARTS = [0n, 1n, 2n, 3n];

function* depositWithdrawCases(): Generator<[EpochTuple, EpochTuple]> {
  for (const dl of LENGTHS) {
    for (const wl of LENGTHS) {
      yield* fractionCases(dl, wl);
    }
  }
}

function* fractionCases(dl: bigint, wl: bigint): Generator<[EpochTuple, EpochTuple]> {
  for (const di of new Set([0n, 1n % dl, dl / 2n, dl - 1n])) {
    for (const wi of new Set([0n, 1n % wl, wl / 2n, wl - 1n])) {
      yield* offsetCases([di, dl], [wi, wl]);
    }
  }
}

function* offsetCases(
  [di, dl]: [bigint, bigint],
  [wi, wl]: [bigint, bigint],
): Generator<[EpochTuple, EpochTuple]> {
  for (const dn of STARTS) {
    for (const offset of OFFSETS) {
      // The withdraw block cannot precede the deposit block.
      if (offset === 0n && wi * dl <= di * wl) {
        continue;
      }
      yield [
        [dn, di, dl],
        [dn + offset, wi, wl],
      ];
    }
  }
}

// The claim epoch is what the deployed script computes.
describe("calcDaoClaimEpoch versus the deployed dao.c model", () => {
  it("matches dao.c minimal since over epoch-length, offset, and fraction combinations", () => {
    let checked = 0;
    for (const [dep, wit] of depositWithdrawCases()) {
      checked += 1;
      const expected = daocMinimalSince(dep, wit);
      const got = ccc.calcDaoClaimEpoch(
        headerLike({ epoch: dep }),
        headerLike({ epoch: wit }),
      );
      const gotScaled = got.integer * got.denominator + got.numerator;
      const expectedScaled = expected[0] * expected[2] + expected[1];
      expect(gotScaled * expected[2]).toBe(expectedScaled * got.denominator);
    }
    expect(checked).toBeGreaterThan(3000);
  });
});

// A tip whole cycles after its deposit at the deposit's fraction, written over another
// denominator, or one step either side of it: uniform draws almost never land there, where
// an equality rolls a cycle too many or too few.
const cycleEdgeArb = fc
  .tuple(
    epochArb,
    fc.bigInt({ min: 1n, max: 3n }),
    fc.bigInt({ min: 1n, max: 4n }),
    fc.constantFrom(-1n, 0n, 1n),
  )
  .map(([deposit, cycles, scale, step]): [EpochTuple, EpochTuple] => {
    const [dn, di, dl] = deposit;
    const index = di * scale + step;
    const length = dl * scale;
    return [deposit, [dn + 180n * cycles, (index + length) % length, length]];
  });

describe("calcDaoClaimEpoch properties", () => {
  it("is dao.c's claim, at or after the tip and within a cycle of it", () => {
    fc.assert(
      fc.property(fc.oneof(depositAndTipArb, cycleEdgeArb), ([deposit, tipEpoch]) => {
        const claim = ccc.calcDaoClaimEpoch(
          headerLike({ epoch: deposit, number: 1n }),
          headerLike({ epoch: tipEpoch, number: 2n }),
        );
        expect(claim.eq(daocMinimalSince(deposit, tipEpoch))).toBe(true);
        const tip = ccc.Epoch.from(tipEpoch);
        expect(claim.compare(tip)).toBeGreaterThanOrEqual(0);
        expect(claim.compare(tip.add(ccc.Epoch.OneNervosDaoCycle))).toBeLessThanOrEqual(
          0,
        );
      }),
    );
  });
});
