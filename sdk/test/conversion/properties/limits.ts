/**
 * Every build stays inside what the deployed scripts accept: at most 64 outputs once it
 * touches the DAO, every deposit-header index under 256, at most 128 orders collected; and
 * its walk takes the first plan that fits, stepping past the DAO limit only for the one
 * plan an iCKB change can push over it. Seeds: see support/chain_state.ts.
 */
import { ccc } from "@ckb-ccc/core";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { completeTransaction } from "../../../src/complete.ts";
import { DAO, ORDER } from "../../../src/constants.ts";
import { MAX_COLLECTED_ORDERS } from "../../../src/conversion/projection.ts";
import type { ConversionDirection } from "../../../src/conversion/types.ts";
import {
  DAO_DEPOSIT_DATA,
  DAO_HEADER_INDEX_LIMIT,
  DAO_OUTPUT_LIMIT,
} from "../../../src/dao.ts";
import {
  accountArb,
  amountPickArb,
  chainState,
  configureProperties,
  feeRateArb,
  pickAmount,
  RUN_BUDGET,
  signerFor,
  type Chain,
} from "./support/chain_state.ts";

// The real completion, recorded: each call is one plan the walk tried.
vi.mock(import("../../../src/complete.ts"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, completeTransaction: vi.fn(actual.completeTransaction) };
});

configureProperties(20);

const DIRECTIONS: ConversionDirection[] = ["ckb-to-ickb", "ickb-to-ckb"];

/** Whether the cell carries the DAO type. */
function isDao(cell: ccc.CellAny): boolean {
  return cell.cellOutput.type?.eq(DAO) === true;
}

/** Checks one completed transaction against the limits of the deployed scripts. */
function expectWithinLimits(chain: Chain, tx: ccc.Transaction): void {
  const inputs = tx.inputs.map(({ previousOutput }) => chain.cell(previousOutput));
  if ([...inputs, ...tx.outputCells].some(isDao)) {
    expect(tx.outputs.length).toBeLessThanOrEqual(DAO_OUTPUT_LIMIT);
  }
  for (const [index, cell] of inputs.entries()) {
    if (!isDao(cell) || cell.outputData === DAO_DEPOSIT_DATA) {
      continue;
    }
    // dao.c reads one byte of the u64 index, so it must stay under 256 and name the deposit.
    const inputType = tx.getWitnessArgs(index)?.inputType;
    const headerIndex = ccc.numFromBytes(inputType ?? "0x");
    expect(headerIndex).toBeLessThan(BigInt(DAO_HEADER_INDEX_LIMIT));
    expect(tx.headerDeps[Number(headerIndex)]).toBe(chain.depositHeaderHash(cell));
  }
  const orders = inputs.filter((cell) => cell.cellOutput.lock.eq(ORDER));
  expect(orders.length).toBeLessThanOrEqual(MAX_COLLECTED_ORDERS);
}

describe("conversion build limits", () => {
  it("stays within the DAO and order limits and takes the first plan that fits", async () => {
    const attempts = vi.mocked(completeTransaction).mock;
    await fc.assert(
      fc.asyncProperty(
        feeRateArb,
        accountArb,
        fc.constantFrom(...DIRECTIONS),
        amountPickArb,
        async (feeRate, spec, direction, pick) => {
          const { chain, state, internals } = chainState(spec, feeRate);
          const amount = pickAmount(pick, internals, direction);
          vi.mocked(completeTransaction).mockClear();
          const result = await buildConversionTransaction(
            signerFor(chain.client()),
            state,
            direction,
            amount,
          );

          const outcomes = attempts.settledResults.map((settled) => {
            if (settled.type !== "fulfilled") {
              throw new Error("A completion threw");
            }
            return settled.value;
          });
          // Only the first plan, the most direct, may be past the DAO limit: one iCKB change.
          const overLimit = outcomes.flatMap((outcome, index) =>
            !outcome.ok && outcome.reason === "dao-output-limit" ? [index] : [],
          );
          expect(overLimit.filter((index) => index > 0)).toEqual([]);
          // The walk stops at the first fundable plan.
          expect(outcomes.slice(0, -1).filter(({ ok }) => ok)).toEqual([]);
          if (!result.ok) {
            return;
          }
          const last = outcomes.at(-1);
          expect(last?.ok === true ? last.tx : undefined).toBe(result.tx);
          expectWithinLimits(chain, result.tx);
        },
      ),
      RUN_BUDGET,
    );
  }, 60_000);
});
