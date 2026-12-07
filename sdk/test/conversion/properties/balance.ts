/**
 * Every built conversion balances: the CKB its inputs bring, DAO interest included, pays
 * its outputs and exactly the `networkFee` it returns, at the rate the read planned, which
 * the fee-rate cap bounds; its iCKB inputs equal its iCKB outputs. Seeds: see
 * support/chain_state.ts.
 */
import { ccc } from "@ckb-ccc/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import type { ConversionDirection } from "../../../src/conversion/types.ts";
import { WALLET_LOCK_UP } from "../../../src/dao.ts";
import { readRawState } from "../../../src/state.ts";
import {
  accountArb,
  amountPickArb,
  Chain,
  chainState,
  configureProperties,
  MAX_FEE_RATE,
  outputUdt,
  pickAmount,
  RUN_BUDGET,
  signerFor,
} from "./support/chain_state.ts";

configureProperties(20);

const DIRECTIONS: ConversionDirection[] = ["ckb-to-ickb", "ickb-to-ckb"];

/** Node medians and caller caps around CCC's ceiling and each other. */
const rateArb = fc.oneof(
  { arbitrary: fc.bigInt({ min: 1000n, max: 5n * MAX_FEE_RATE }), weight: 2 },
  {
    arbitrary: fc.constantFrom(MAX_FEE_RATE - 1n, MAX_FEE_RATE, MAX_FEE_RATE + 1n),
    weight: 1,
  },
);

describe("conversion balance", () => {
  it("balances CKB and iCKB and pays the planned fee, within the cap", async () => {
    await fc.assert(
      fc.asyncProperty(
        rateArb,
        fc.option(rateArb, { nil: undefined }),
        accountArb,
        fc.constantFrom(...DIRECTIONS),
        amountPickArb,
        async (median, cap, spec, direction, pick) => {
          const { system } = await readRawState(
            new Chain().client({ feeRateMedian: median }),
            [],
            WALLET_LOCK_UP,
            cap,
          );
          // CCC clamps the node's median at the cap, the caller's replacing its ceiling.
          const ceiling = cap ?? MAX_FEE_RATE;
          expect(system.feeRate).toBe(ccc.numMin(median, ceiling));

          const { chain, state, internals } = chainState(spec, system.feeRate);
          const amount = pickAmount(pick, internals, direction);
          const result = await buildConversionTransaction(
            signerFor(chain.client()),
            state,
            direction,
            amount,
          );
          if (!result.ok) {
            return;
          }
          const { tx, networkFee } = result;
          const outPoints = tx.inputs.map(({ previousOutput }) => previousOutput);
          const ckbIn = outPoints.reduce(
            (sum, outPoint) => sum + chain.inputCkb(outPoint),
            0n,
          );
          expect(ckbIn).toBe(tx.getOutputsCapacity() + networkFee);
          expect(networkFee).toBe(tx.estimateFee(system.feeRate));
          expect(networkFee).toBeLessThanOrEqual(tx.estimateFee(ceiling));

          const spent = new Set(outPoints.map((outPoint) => outPoint.toHex()));
          const valueOf = (
            items: ReadonlyArray<{ cell: ccc.Cell; udtValue: bigint }>,
          ): bigint =>
            items
              .filter(({ cell }) => spent.has(cell.outPoint.toHex()))
              .reduce((sum, { udtValue }) => sum + udtValue, 0n);
          // iCKB Logic: receipts mint their value, withdrawn pool deposits burn theirs.
          const ickbIn =
            outPoints.reduce(
              (sum, outPoint) => sum + outputUdt(chain.cell(outPoint)),
              0n,
            ) +
            valueOf(internals.receipts) -
            valueOf(internals.poolDeposits);
          const ickbOut = [...tx.outputCells].reduce(
            (sum, cell) => sum + outputUdt(cell),
            0n,
          );
          expect(ickbIn).toBe(ickbOut);
        },
      ),
      RUN_BUDGET,
    );
  }, 60_000);
});
