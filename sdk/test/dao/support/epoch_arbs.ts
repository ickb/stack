import { ccc } from "@ckb-ccc/core";
import fc from "fast-check";

export type EpochTuple = [bigint, bigint, bigint];

export const epochArb: fc.Arbitrary<EpochTuple> = fc
  .record({
    n: fc.bigInt({ min: 0n, max: 10_000n }),
    l: fc.bigInt({ min: 1n, max: 1800n }),
    i: fc.bigInt({ min: 0n, max: 1799n }),
  })
  .map(({ n, l, i }): EpochTuple => [n, i % l, l]);

/** A deposit and a later tip, from the same epoch to several cycles on. */
export const depositAndTipArb: fc.Arbitrary<[EpochTuple, EpochTuple]> = fc
  .tuple(
    epochArb,
    fc.bigInt({ min: 0n, max: 800n }),
    fc.bigInt({ min: 1n, max: 1800n }),
    fc.bigInt({ min: 0n, max: 1799n }),
  )
  .map(([deposit, ahead, l, i]): [EpochTuple, EpochTuple] => [
    deposit,
    [deposit[0] + ahead, i % l, l],
  ])
  .filter(([deposit, tip]) => ccc.Epoch.from(tip).compare(deposit) > 0);
