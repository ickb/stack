/**
 * The send pays at most the fee its build planned: for any built conversion,
 * `commitTransaction` broadcasts it at its `networkFee` and throws before any broadcast once
 * the planned fee is a shannon or more below what the chain takes. Seeds: see
 * support/chain_state.ts.
 */
import { ccc } from "@ckb-ccc/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import type { ConversionDirection } from "../../../src/conversion/types.ts";
import { commitTransaction } from "../../../src/send/commit_transaction.ts";
import {
  accountArb,
  amountPickArb,
  chainState,
  configureProperties,
  feeRateArb,
  LOCK,
  pickAmount,
  RUN_BUDGET,
} from "./support/chain_state.ts";

configureProperties(15);

const DIRECTIONS: ConversionDirection[] = ["ckb-to-ickb", "ickb-to-ckb"];

/** Signs by keeping the transaction as is: the send checks bodies and fees, not signatures. */
class KeepingSigner extends ccc.SignerCkbScriptReadonly {
  public override async signOnlyTransaction(
    txLike: ccc.TransactionLike,
  ): Promise<ccc.Transaction> {
    await Promise.resolve();
    return ccc.Transaction.from(txLike);
  }
}

/** How far under the chain's fee the planned one falls: one shannon mostly, or more. */
const shortfallArb = fc.oneof(
  { arbitrary: fc.constant(1n), weight: 2 },
  { arbitrary: fc.bigInt({ min: 1n, max: ccc.fixedPointFrom(1) }), weight: 1 },
);

describe("conversion commit", () => {
  it("broadcasts at the planned fee and throws before broadcast below it", async () => {
    await fc.assert(
      fc.asyncProperty(
        feeRateArb,
        accountArb,
        fc.constantFrom(...DIRECTIONS),
        amountPickArb,
        shortfallArb,
        async (feeRate, spec, direction, pick, shortfall) => {
          const { chain, state, internals } = chainState(spec, feeRate);
          const amount = pickAmount(pick, internals, direction);
          const sends: ccc.Hex[] = [];
          const signer = new KeepingSigner(chain.client({ sends }), LOCK);
          const result = await buildConversionTransaction(
            signer,
            state,
            direction,
            amount,
          );
          if (!result.ok) {
            return;
          }

          const under = commitTransaction(signer, {
            ...result,
            networkFee: result.networkFee - shortfall,
          });
          await expect(under.next()).rejects.toThrow("planned");
          expect(sends).toEqual([]);

          const planned = commitTransaction(signer, result);
          await expect(planned.next()).resolves.toMatchObject({
            value: { ok: true, status: "sent" },
          });
          await planned.return();
          expect(sends).toHaveLength(1);
        },
      ),
      RUN_BUDGET,
    );
  }, 60_000);
});
