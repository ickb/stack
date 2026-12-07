import { ccc } from "@ckb-ccc/core";
import { DAO, ICKB_LOGIC } from "../../../../src/constants.ts";
import { receiptPhase2Capacity } from "../../../../src/logic.ts";

import { afterEach, describe, expect, it, vi } from "vitest";
import { ICKB_REFILL_BELOW } from "../../../src/bot/policy.ts";
import { buildTransaction } from "../../../src/bot/transaction.ts";
import { CKB_RESERVE } from "../../../src/shared/reserve.ts";
import { botRuntime, botState, marketOrder } from "../fixtures/bot.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const RICH_CKB = ccc.fixedPointFrom(500_000);

describe("buildTransaction deposit", () => {
  it("deposits one cap-sized deposit when iCKB is under the refill line", async () => {
    const runtime = botRuntime();

    const result = await buildTransaction(
      runtime,
      botState({
        ckbAvailable: RICH_CKB,
        ickbAvailable: 0n,
        depositCapacity: ccc.fixedPointFrom(1100),
      }),
    );

    if (result.kind !== "built") {
      throw new Error("Expected a built transaction");
    }
    // One deposit of the state's capacity, its receipt at the change lock, then change.
    const [depositOutput, receipt] = result.tx.outputs;
    expect(depositOutput?.capacity).toBe(ccc.fixedPointFrom(1100));
    expect(depositOutput?.lock.eq(ICKB_LOGIC)).toBe(true);
    expect(depositOutput?.type?.eq(DAO)).toBe(true);
    expect(receipt?.lock.eq(botState().changeLock)).toBe(true);
    expect(receipt?.type?.eq(ICKB_LOGIC)).toBe(true);
    expect(result.tx.outputs).toHaveLength(3);
    expect(result).toMatchObject({
      kind: "built",
      decision: {
        actions: { deposits: 1 },
        rebalance: { deposit: "low_ickb", ring: { poolDepositCount: 0 } },
        core: { kind: "deposit", attempts: 1 },
      },
    });
  });

  it("plans the refill on the balances the match leaves, the receipt in its cost", async () => {
    // The buyer takes 100 iCKB for 200 CKB: the refill line is crossed only after the match,
    // and the deposit with its receipt is affordable only with the CKB the match brings.
    const runtime = botRuntime();
    const depositCapacity = ccc.fixedPointFrom(1100);
    const cost = depositCapacity + receiptPhase2Capacity(botState().changeLock);
    const buyer = marketOrder({
      byte: "74",
      ckb: ccc.fixedPointFrom(200),
      udt: 0n,
      ratio: { ckbScale: 1n, udtScale: 2n },
    });
    const deposit = async (ckbAfterMatch: bigint): Promise<unknown> =>
      (
        await buildTransaction(
          runtime,
          botState({
            orderBook: [buyer],
            ckbAvailable: ckbAfterMatch - ccc.fixedPointFrom(200),
            ickbAvailable: ICKB_REFILL_BELOW + ccc.fixedPointFrom(50),
            depositCapacity,
          }),
        )
      ).decision.rebalance.deposit;

    await expect(deposit(CKB_RESERVE + cost)).resolves.toBe("low_ickb");
    await expect(deposit(CKB_RESERVE + cost - 1n)).resolves.toBeUndefined();
  });
});
