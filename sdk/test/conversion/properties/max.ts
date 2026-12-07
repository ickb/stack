/**
 * A Max button's amount converts: `ckbConvertible` and `ickbConvertible`, and a shannon under
 * either, build, or fail only for a documented reason: an amount below the order minimum,
 * or iCKB with too little CKB for its cells (`insufficient-capacity`). An iCKB amount past
 * `ickbConvertible` but within the balance is `exceeds-one-transaction`. Seeds: see
 * support/chain_state.ts.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { minimumOrderAmount } from "../../../src/conversion/estimate.ts";
import type { ConversionDirection } from "../../../src/conversion/types.ts";
import {
  accountArb,
  chainState,
  configureProperties,
  feeRateArb,
  RUN_BUDGET,
  signerFor,
} from "./support/chain_state.ts";

configureProperties(12);

const DIRECTIONS: ConversionDirection[] = ["ckb-to-ickb", "ickb-to-ckb"];
const EXCEEDS = { ok: false, reason: "exceeds-one-transaction" };

describe("conversion Max", () => {
  it("builds the Max, or fails only for a documented reason", async () => {
    await fc.assert(
      fc.asyncProperty(
        feeRateArb,
        accountArb,
        fc.constantFrom(...DIRECTIONS),
        fc.constantFrom(-1n, 0n),
        async (feeRate, spec, direction, offset) => {
          const { chain, state, internals } = chainState(spec, feeRate);
          const signer = signerFor(chain.client());
          const toIckb = direction === "ckb-to-ickb";
          const max = toIckb ? internals.ckbConvertible : internals.ickbConvertible;
          // A shannon past the iCKB Max, still within the balance.
          const past =
            !toIckb && max + 1n <= internals.ickbAvailable
              ? await buildConversionTransaction(signer, state, direction, max + 1n)
              : EXCEEDS;
          expect(past).toEqual(EXCEEDS);

          const amount = max + offset;
          // Documented: a Max below the order minimum has no order to mint.
          if (amount < minimumOrderAmount(toIckb, internals)) {
            return;
          }
          const result = await buildConversionTransaction(
            signer,
            state,
            direction,
            amount,
          );
          if (result.ok) {
            return;
          }
          // Documented: the iCKB Max sets no CKB aside for the cells it creates.
          const documented = !toIckb && result.reason === "insufficient-capacity";
          expect({ direction, amount, reason: result.reason, documented }).toMatchObject({
            documented: true,
          });
        },
      ),
      RUN_BUDGET,
    );
  }, 60_000);
});
