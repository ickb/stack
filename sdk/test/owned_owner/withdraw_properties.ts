/**
 * Property layer over the phase-2 header index `withdraw` writes, for any header deps the
 * transaction already holds and any batch the projection lets through.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { headerLike, script } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DAO, OWNED_OWNER } from "../../src/constants.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../../src/dao.ts";
import {
  encodeOwnerData,
  OwnerCell,
  withdraw,
  WithdrawalGroup,
} from "../../src/owned_owner.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 200,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const hashOf = (tag: number, index: number): ccc.Hex =>
  ccc.hexFrom(ccc.numToBytes((BigInt(tag) << 32n) + BigInt(index), 32));

/** A request of a deposit at `depositHeader`, with its owner marker one output after it. */
function group(index: number, depositHeader: ccc.ClientBlockHeader): WithdrawalGroup {
  const cell = ccc.Cell.from({
    outPoint: { txHash: hashOf(3, index), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(100082), lock: OWNED_OWNER, type: DAO },
    outputData: ccc.mol.Uint64LE.encode(depositHeader.number),
  });
  const owner = new OwnerCell(
    ccc.Cell.from({
      outPoint: { txHash: hashOf(3, index), index: 1n },
      cellOutput: { capacity: 61n, lock: script("44"), type: OWNED_OWNER },
      outputData: encodeOwnerData({ ownedDistance: -1n }),
    }),
  );
  const requestHeader = headerLike({ number: 10n, hash: hashOf(2, index % 7) });
  return new WithdrawalGroup(
    {
      cell,
      depositHeader,
      requestHeader,
      claimEpoch: ccc.Epoch.from([180n, 0n, 1n]),
      isReady: true,
      ckbValue: cell.cellOutput.capacity,
    },
    owner,
  );
}

// Header deps a receipt or request step pushed first, past the limit in a fair share of
// runs, some of them deposit headers of the batch; a batch of up to the limit's worth of
// distinct deposits, some shared.
const caseArb = fc.record({
  priorHeaders: fc.oneof(
    fc.nat(8),
    fc.integer({ min: DAO_HEADER_INDEX_LIMIT - 8, max: DAO_HEADER_INDEX_LIMIT + 40 }),
  ),
  priorDeposits: fc.nat(3),
  deposits: fc.array(fc.nat(DAO_HEADER_INDEX_LIMIT - 1), {
    minLength: 1,
    maxLength: 40,
  }),
});

describe("withdraw properties", () => {
  it("names each request's deposit header by an index the deployed script can read", () => {
    fc.assert(
      fc.property(caseArb, ({ priorHeaders, priorDeposits, deposits }) => {
        const tx = ccc.Transaction.default();
        for (let index = 0; index < priorHeaders; index += 1) {
          tx.headerDeps.push(hashOf(4, index));
        }
        tx.headerDeps.push(...deposits.slice(0, priorDeposits).map((d) => hashOf(1, d)));
        const groups = deposits.map((d, index) =>
          group(index, headerLike({ number: BigInt(d) + 1n, hash: hashOf(1, d) })),
        );

        const built = withdraw(tx, groups);

        expect(new Set(built.headerDeps).size).toBe(built.headerDeps.length);
        for (const [index, { owned }] of groups.entries()) {
          const inputType = built.getWitnessArgs(index)?.inputType ?? "0x";
          const headerIndex = Number(ccc.numLeFromBytes(inputType));
          expect(headerIndex).toBeLessThan(DAO_HEADER_INDEX_LIMIT);
          expect(built.headerDeps[headerIndex]).toBe(owned.depositHeader.hash);
          expect(built.headerDeps).toContain(owned.requestHeader.hash);
        }
      }),
    );
  });
});
