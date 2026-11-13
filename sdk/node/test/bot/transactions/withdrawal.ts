import { ccc } from "@ckb-ccc/core";
import type { CompleteTransactionResult } from "../../../../src/complete.ts";
import { DAO } from "../../../../src/constants.ts";
import { projectState } from "../../../../src/conversion/projection.ts";
import { DAO_HEADER_INDEX_LIMIT, DAO_OUTPUT_LIMIT } from "../../../../src/dao.ts";
import { broadcastBeforeOf, internalsOf } from "../../../../src/internal.ts";
import type { DepositCell } from "../../../../src/logic.ts";
import { ICKB_DEPOSIT_CAP } from "../../../../src/udt.ts";

import { afterEach, describe, expect, it, vi } from "vitest";
import { ICKB_WITHDRAW_ABOVE } from "../../../src/bot/policy.ts";
import { buildTransaction } from "../../../src/bot/transaction.ts";
import type { Runtime } from "../../../src/bot/types.ts";
import {
  botRuntime,
  botState,
  botSystem,
  FUNDED_CHANGE,
  l1AccountState,
  marketOrder,
  PLANNED_FEE,
  readyDeposit,
  testWithdrawal,
} from "../fixtures/bot.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Completion that funds every core carrying at most `maxRequests` withdrawal requests. */
function completingUpTo(maxRequests: number): Runtime["completeTransaction"] {
  return async (txLike): Promise<CompleteTransactionResult> => {
    await Promise.resolve();
    const tx = ccc.Transaction.from(txLike).clone();
    const requests = tx.outputs.filter((output) => output.type?.eq(DAO) === true);
    if (requests.length > maxRequests) {
      return {
        ok: false,
        reason: "insufficient-capacity",
        cause: new ccc.ErrorTransactionInsufficientCapacity(1n),
      };
    }
    if (requests.length === 0) {
      tx.addOutput({ capacity: FUNDED_CHANGE, lock: botState().changeLock }, "0x");
    }
    return { ok: true, tx, plannedFee: PLANNED_FEE };
  };
}

/** Surplus deposits in one covered ring: an anchor per window plus these extras. */
function pool(extras: DepositCell[]): DepositCell[] {
  return [readyDeposit("a0", ICKB_DEPOSIT_CAP + 1n), ...extras];
}

describe("buildTransaction withdrawal", () => {
  it("counts CKB in flight against stress", async () => {
    const runtime = botRuntime({ completeTransaction: completingUpTo(1) });
    const drained = {
      ckbAvailable: ccc.fixedPointFrom(1000),
      ickbAvailable: ICKB_WITHDRAW_ABOVE + 1n,
      poolDeposits: pool([]),
    };

    const stressed = await buildTransaction(runtime, botState(drained));
    const covered = await buildTransaction(
      runtime,
      // Two requests still maturing, 100,082 CKB each, cover the deposit the stress needs.
      botState({
        ...drained,
        pendingWithdrawals: [
          testWithdrawal("e1", undefined, false),
          testWithdrawal("e2", undefined, false),
        ],
      }),
    );

    expect(stressed.decision.rebalance).toMatchObject({
      withdrawal: { candidateCount: 1, stress: true },
    });
    expect(covered.decision.rebalance.withdrawal).toBeUndefined();
  });

  it("counts the CKB a match brings in against stress", async () => {
    // A buyer paying two CKB per iCKB brings 200,000 CKB, past the deposit the stress needs.
    const buyer = marketOrder({
      byte: "37",
      ckb: ccc.fixedPointFrom(200_000),
      udt: 0n,
      ratio: { ckbScale: 1n, udtScale: 2n },
    });

    const result = await buildTransaction(
      botRuntime({ completeTransaction: completingUpTo(1) }),
      botState({
        orderBook: [buyer],
        ckbAvailable: ccc.fixedPointFrom(1000),
        ickbAvailable: ICKB_WITHDRAW_ABOVE + ccc.fixedPointFrom(200_000),
        poolDeposits: pool([]),
      }),
    );

    expect(result.decision.match).toMatchObject({ partialCount: 1 });
    expect(result.decision.rebalance.withdrawal).toBeUndefined();
  });

  it("requests the longest fundable prefix of the surplus chain, oldest first", async () => {
    const first = readyDeposit("81", 4n, 30n);
    const second = readyDeposit("82", 6n, 35n);
    const third = readyDeposit("83", 5n, 40n);
    const completeTransaction = completingUpTo(2);
    const runtime = botRuntime({ completeTransaction });

    const result = await buildTransaction(
      runtime,
      botState({
        ckbAvailable: ccc.fixedPointFrom(500_000),
        ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
        poolDeposits: pool([third, first, second]),
      }),
    );

    expect(result).toMatchObject({
      kind: "built",
      decision: {
        actions: { withdrawalRequests: 2 },
        rebalance: { withdrawal: { candidateCount: 3, stress: false } },
        core: { kind: "withdraw", attempts: 2 },
      },
    });
    if (result.kind !== "built") {
      throw new Error("Expected a built transaction");
    }
    // The longest prefix completion funds: the two oldest surplus deposits, in that order.
    expect(result.tx.inputs.map(({ previousOutput }) => previousOutput.toHex())).toEqual(
      [first, second].map(({ cell }) => cell.outPoint.toHex()),
    );
    // The earliest requested claim (thirty minutes out) less the bot's fifteen-minute reserve.
    expect(broadcastBeforeOf(result)?.epoch.eq(ccc.Epoch.from([0n, 15n, 240n]))).toBe(
      true,
    );
  });

  it("starts the chain at half the DAO output limit, a request and a marker each", async () => {
    const surplus = Array.from({ length: 40 }, (_, index) =>
      readyDeposit((0xb0 + index).toString(16), 1n),
    );

    const result = await buildTransaction(
      botRuntime({ completeTransaction: completingUpTo(DAO_OUTPUT_LIMIT) }),
      botState({
        ckbAvailable: ccc.fixedPointFrom(500_000),
        ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
        poolDeposits: pool(surplus),
      }),
    );

    expect(result.decision).toMatchObject({
      actions: { withdrawalRequests: DAO_OUTPUT_LIMIT / 2 },
      core: { kind: "withdraw", attempts: 1 },
    });
  });

  it("starts the chain past a surplus deposit larger than the budget", async () => {
    // The pool anchor stays the largest; the oversize surplus alone repeats the next chain.
    const oversize = readyDeposit("85", ICKB_DEPOSIT_CAP + 200n, 30n);
    const fitting = readyDeposit("86", 4n, 35n);
    const completeTransaction = vi.fn(completingUpTo(1));
    const runtime = botRuntime({ completeTransaction });

    const result = await buildTransaction(
      runtime,
      botState({
        ckbAvailable: ccc.fixedPointFrom(500_000),
        ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
        poolDeposits: [readyDeposit("a0", ICKB_DEPOSIT_CAP + 300n), oversize, fitting],
      }),
    );

    expect(completeTransaction).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      kind: "built",
      decision: {
        rebalance: { withdrawal: { candidateCount: 2 } },
        core: { kind: "withdraw", attempts: 1 },
        actions: { withdrawalRequests: 1 },
      },
    });
  });

  it("budgets the withdrawal from one transaction's iCKB after the match", async () => {
    // The buyer takes 100 iCKB for 200 CKB, leaving the transaction's offered iCKB 100
    // short of the surplus deposit, whatever the bot holds in all.
    const surplus = readyDeposit("88", ICKB_DEPOSIT_CAP / 4n);
    const buyer = marketOrder({
      byte: "74",
      ckb: ccc.fixedPointFrom(200),
      udt: 0n,
      ratio: { ckbScale: 1n, udtScale: 2n },
    });
    const withdrawing = async (ickbConvertible: bigint): Promise<unknown> =>
      (
        await buildTransaction(
          botRuntime({ completeTransaction: completingUpTo(1) }),
          botState({
            orderBook: [buyer],
            ckbAvailable: ccc.fixedPointFrom(500_000),
            ickbAvailable: 2n * ICKB_WITHDRAW_ABOVE,
            ickbConvertible,
            poolDeposits: pool([surplus]),
          }),
        )
      ).decision.actions.withdrawalRequests;
    const afterMatch = ccc.fixedPointFrom(100);

    await expect(withdrawing(surplus.udtValue + afterMatch)).resolves.toBe(1);
    await expect(withdrawing(surplus.udtValue + afterMatch - 1n)).resolves.toBe(0);
  });

  it("collects alone when no withdrawal prefix can complete, and skips when there is nothing", async () => {
    const only = readyDeposit("87", 4n);
    const runtime = botRuntime({ completeTransaction: completingUpTo(0) });
    const state = {
      ckbAvailable: ccc.fixedPointFrom(500_000),
      ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
      poolDeposits: pool([only]),
    };

    await expect(
      buildTransaction(
        runtime,
        botState({
          ...state,
          readyWithdrawals: [testWithdrawal("88")],
          hasCollectable: true,
        }),
      ),
    ).resolves.toMatchObject({
      kind: "built",
      decision: {
        actions: { withdrawalRequests: 0, withdrawals: 1 },
        core: { kind: "none", attempts: 2 },
      },
    });
    await expect(buildTransaction(runtime, botState(state))).resolves.toMatchObject({
      kind: "skipped",
      reason: "no_fundable_candidate",
    });
  });

  it("collects the projection's ready batch; a request in the same transaction costs it no slot", async () => {
    // One more matured withdrawal than the DAO script addresses; the projection keeps the
    // last one pending for the next turn (no receipts, so every slot is a withdrawal's).
    const withdrawalGroups = Array.from(
      { length: DAO_HEADER_INDEX_LIMIT + 1 },
      (_, index) => testWithdrawal("00", index + 1),
    );
    const { readyWithdrawals, pendingWithdrawals } = internalsOf(
      projectState(
        botSystem(),
        { ...l1AccountState().account, withdrawalGroups },
        [],
        botState().changeLock,
      ),
    );
    expect(readyWithdrawals).toHaveLength(DAO_HEADER_INDEX_LIMIT);
    expect(pendingWithdrawals).toHaveLength(1);
    const runtime = botRuntime({ completeTransaction: completingUpTo(1) });
    const collections = { readyWithdrawals, pendingWithdrawals };

    // The fixtures share one request header, pushed after the deposit headers.
    await expect(
      buildTransaction(
        runtime,
        botState({ ckbAvailable: ccc.fixedPointFrom(500_000), ...collections }),
      ),
    ).resolves.toMatchObject({
      kind: "built",
      decision: {
        actions: { withdrawalRequests: 0, withdrawals: DAO_HEADER_INDEX_LIMIT },
        transactionShape: { headerDeps: DAO_HEADER_INDEX_LIMIT + 1 },
      },
    });
    // The withdrawals' deposit headers go first, so the request's own deposit header never
    // pushes one past the limit: the full batch and the request ride together.
    await expect(
      buildTransaction(
        runtime,
        botState({
          ckbAvailable: ccc.fixedPointFrom(500_000),
          ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
          poolDeposits: pool([readyDeposit("81", 4n)]),
          ...collections,
        }),
      ),
    ).resolves.toMatchObject({
      kind: "built",
      decision: {
        actions: { withdrawalRequests: 1, withdrawals: DAO_HEADER_INDEX_LIMIT },
        core: { kind: "withdraw", attempts: 1 },
        transactionShape: { headerDeps: DAO_HEADER_INDEX_LIMIT + 2 },
      },
    });
    await expect(
      buildTransaction(
        runtime,
        botState({
          ckbAvailable: ccc.fixedPointFrom(500_000),
          ickbAvailable: ICKB_WITHDRAW_ABOVE + 100n,
          poolDeposits: pool([readyDeposit("81", 4n)]),
          readyWithdrawals: readyWithdrawals.slice(1),
          pendingWithdrawals,
        }),
      ),
    ).resolves.toMatchObject({
      kind: "built",
      decision: {
        actions: { withdrawalRequests: 1, withdrawals: DAO_HEADER_INDEX_LIMIT - 1 },
        core: { kind: "withdraw", attempts: 1 },
      },
    });
  });
});
