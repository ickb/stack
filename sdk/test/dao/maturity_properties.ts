/**
 * Property layer over the deposit maturity window and the broadcast deadline, for any
 * deposit, tip and lock-up policy the dao.ts contract admits.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { headerLike } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BOT_LOCK_UP,
  broadcastDeadline,
  depositMaturity,
  type LockUpPolicy,
  WALLET_LOCK_UP,
} from "../../src/dao.ts";
import { depositAndTipArb, epochArb, type EpochTuple } from "./support/epoch_arbs.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 1000,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const cycle = ccc.Epoch.OneNervosDaoCycle;

const spanArb = (maxEpochs: bigint): fc.Arbitrary<ccc.Epoch> =>
  fc
    .record({
      n: fc.bigInt({ min: 0n, max: maxEpochs }),
      d: fc.bigInt({ min: 1n, max: 24n }),
      k: fc.bigInt({ min: 0n, max: 23n }),
    })
    .map(({ n, d, k }) => ccc.Epoch.from([n, k % d, d]));

// Any policy the LockUpPolicy contract admits, windows up to two cycles included: the
// clamp to one cycle is only exercised past it.
const policyArb: fc.Arbitrary<LockUpPolicy> = fc.oneof(
  fc.constantFrom(BOT_LOCK_UP, WALLET_LOCK_UP),
  fc
    .tuple(spanArb(20n), spanArb(160n), spanArb(360n))
    .filter(([reserve, margin, window]) =>
      [reserve, margin, window].every((span) => span.compare(ccc.Epoch.Genesis) > 0),
    )
    .map(([reserve, margin, window]) => ({
      broadcastReserve: reserve,
      minLockUp: reserve.add(margin),
      maxLockUp: reserve.add(margin).add(window),
    }))
    .filter(({ minLockUp }) => minLockUp.compare(cycle) < 0),
);

// A tip exactly the policy's minimum or maximum before a claim: uniform draws almost
// never land on the window's edges, where a flipped comparison lives.
const edgeArb = fc
  .tuple(epochArb, policyArb, fc.bigInt({ min: 1n, max: 3n }), fc.boolean())
  .map(([deposit, policy, k, atMin]): [[EpochTuple, EpochTuple], LockUpPolicy] => {
    const claim = ccc.Epoch.from(deposit).add([180n * k, 0n, 1n]);
    const tip = claim.sub(atMin ? policy.minLockUp : policy.maxLockUp);
    return [[deposit, [tip.integer, tip.numerator, tip.denominator]], policy];
  })
  .filter(([[deposit, tip]]) => ccc.Epoch.from(tip).compare(deposit) > 0);

const ALL_HOLD = { unrolled: true, insideWindow: true, deadlineAfterTip: true };

describe("DAO maturity properties", () => {
  it("a ready deposit's claim is past the margin, inside the window, and leaves a deadline after the tip", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.tuple(depositAndTipArb, policyArb), edgeArb),
        ([[deposit, tipEpoch], policy]) => {
          const tip = headerLike({ epoch: tipEpoch, number: 2n });
          const claim = ccc.calcDaoClaimEpoch(
            headerLike({ epoch: deposit, number: 1n }),
            tip,
          );
          const { maturity, isReady } = depositMaturity(claim, tip, policy);
          expect(maturity.compare(tip.epoch.add(policy.minLockUp))).toBeGreaterThan(0);
          // The send refuses a tip at or past the deadline; a ready plan must clear it.
          const deadline = broadcastDeadline([claim], policy)?.epoch ?? tip.epoch;
          const whenReady = {
            unrolled: maturity.eq(claim),
            insideWindow: maturity.compare(tip.epoch.add(policy.maxLockUp)) < 0,
            deadlineAfterTip: deadline.compare(tip.epoch) > 0,
          };
          expect(isReady ? whenReady : ALL_HOLD).toEqual(ALL_HOLD);
        },
      ),
    );
  });
});
