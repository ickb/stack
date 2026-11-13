import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBaseTransaction } from "../../../src/build.ts";
import { projectState } from "../../../src/conversion/projection.ts";
import { internalsOf } from "../../../src/internal.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { ICKB_DEPOSIT_CAP, ickbValue } from "../../../src/udt.ts";
import {
  makeOrderGroup,
  projectionOrderGroup,
} from "../../conversion/planning/support/sdk_order_support.ts";
import {
  nativeUdtCell,
  plainCapacityCell,
  projectionReadyDeposit,
  receiptValue,
  withdrawalValue,
} from "../../conversion/withdrawal_quotes/support/sdk_cell_support.ts";
import { headerLike, state } from "../../transaction/base/support/sdk_core_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("projectState", () => {
  it("collects at most 128 orders in one transaction, the rest the next", () => {
    // 383 orders exhaust the deployed order script's heap in one transaction; anyone can
    // mint groups whose master carries the user's lock, so an uncapped set would stall.
    const orders = Array.from({ length: 383 }, () =>
      projectionOrderGroup({
        ckbValue: 11n,
        udtValue: 13n,
        isDualRatio: false,
        isMatchable: false,
      }),
    );
    const account = {
      capacityCells: [],
      nativeUdtCells: [],
      receipts: [],
      withdrawalGroups: [],
    };

    const projected = internalsOf(projectState(state(), account, orders, script("11")));

    expect(projected.availableOrders).toHaveLength(128);
    expect(projected.pendingOrders).toHaveLength(255);
    // The scan order stays: the first 128 are collected now.
    expect(projected.availableOrders).toEqual(orders.slice(0, 128));
    expect(projected.pendingOrders).toEqual(orders.slice(128));
    // Orders past the cap are pending value, not spendable now.
    expect(projected.ckbAvailable).toBe(11n * 128n);
    expect(projected.ickbAvailable).toBe(13n * 128n);

    // Each melted order spends its order cell and its master.
    const tx = buildBaseTransaction(ccc.Transaction.default(), projected);
    expect(tx.inputs).toHaveLength(2 * 128);
  });

  it("projects one flat state from the system, the account and the orders to collect", () => {
    const nativeCkb = ccc.fixedPointFrom(50);
    const readyWithdrawal = withdrawalValue({
      ckbValue: 11n,
      udtValue: 0n,
      isReady: true,
      byte: "36",
    });
    const pendingWithdrawal = withdrawalValue({
      ckbValue: 17n,
      udtValue: 0n,
      isReady: false,
      maturityUnix: 5000n,
      byte: "37",
    });
    const matchable = projectionOrderGroup({
      ckbValue: 31n,
      udtValue: 37n,
      isDualRatio: false,
      isMatchable: true,
    });
    Object.defineProperty(matchable.order, "maturity", { value: 7000n });
    const receipt = receiptValue(41n, 43n);
    const nativeUdt = nativeUdtCell(7n, { byte: "46" });
    const account = {
      capacityCells: [plainCapacityCell(nativeCkb)],
      nativeUdtCells: [nativeUdt],
      receipts: [receipt],
      withdrawalGroups: [readyWithdrawal, pendingWithdrawal],
    };
    const currentSystem = state({ tip: headerLike(0n, { timestamp: 1000n }) });

    const projected = projectState(currentSystem, account, [matchable], script("11"));

    // A buy at par fails the bot's whole-fill rule, so it is collected.
    const liquidCkb = nativeCkb + nativeUdt.cellOutput.capacity;
    const ckbConvertible = internalsOf(projected).ckbConvertible;
    // An app sees these alone; the rest is the SDK's.
    expect(Object.keys(projected)).toEqual([
      "exchangeRatio",
      "ckbNative",
      "ickbNative",
      "ckbCollectable",
      "ickbCollectable",
      "ckbConverting",
      "ickbConverting",
      "ckbConvertible",
      "ickbConvertible",
      "hasCollectable",
      "positions",
      "poolIckb",
      "poolCkb",
      "apyPercent",
    ]);
    expect(projected).toMatchObject({
      exchangeRatio: currentSystem.exchangeRatio,
      ckbNative: liquidCkb,
      ickbNative: 7n,
      ckbCollectable: 41n + 11n + 31n,
      ickbCollectable: 43n + 37n,
      ckbConverting: 17n,
      ickbConverting: 0n,
      ckbConvertible,
      // Below every share, the iCKB Max is everything available.
      ickbConvertible: 7n + 43n + 37n,
      hasCollectable: true,
      poolIckb: 0n,
      poolCkb: 0n,
      apyPercent: currentSystem.apyPercent,
    });
    // The fixture system carries more than a read's: only the internals' own fields count.
    expect(internalsOf(projected)).toMatchObject({
      tip: currentSystem.tip,
      feeRate: currentSystem.feeRate,
      exchangeRatio: currentSystem.exchangeRatio,
      depositCapacity: currentSystem.depositCapacity,
      orderBook: currentSystem.orderBook,
      poolDeposits: currentSystem.poolDeposits,
      apyPercent: currentSystem.apyPercent,
      lockUp: currentSystem.lockUp,
      changeLock: script("11"),
      cells: [...account.capacityCells, nativeUdt],
      receipts: [receipt],
      readyWithdrawals: [readyWithdrawal],
      pendingWithdrawals: [pendingWithdrawal],
      availableOrders: [matchable],
      pendingOrders: [],
      hasCollectable: true,
      ckbAvailable: liquidCkb + 41n + 11n + 31n,
      ickbAvailable: 7n + 43n + 37n,
      ckbConvertible,
      ickbConvertible: 7n + 43n + 37n,
    });
  });

  it("totals the pool's iCKB and CKB, a deposit above the soft cap at its discount", () => {
    // At genesis's accumulated rate a CKB of free capacity is worth an iCKB.
    const tip = headerLike(0n, {
      timestamp: 1000n,
      dao: { c: 0n, ar: 10n ** 16n, s: 0n, u: 0n },
    });
    // Valued as the scan values them: iCKB at the deposit header, above the cap less 10%.
    const deposit = (
      free: bigint,
      id: string,
    ): ReturnType<typeof projectionReadyDeposit> =>
      projectionReadyDeposit(ickbValue(free, tip), 0n, { ckbValue: free + 82n, id });
    const atCap = deposit(ICKB_DEPOSIT_CAP, "e1");
    const aboveCap = deposit(2n * ICKB_DEPOSIT_CAP, "e2");
    expect(aboveCap.udtValue).toBe(ICKB_DEPOSIT_CAP + (9n * ICKB_DEPOSIT_CAP) / 10n);

    const system = state({ tip, poolDeposits: [atCap, aboveCap], apyPercent: 2.03 });
    const projected = projectState(
      system,
      { capacityCells: [], nativeUdtCells: [], receipts: [], withdrawalGroups: [] },
      [],
      script("11"),
    );

    expect(projected.poolIckb).toBe(atCap.udtValue + aboveCap.udtValue);
    expect(projected.poolCkb).toBe(3n * ICKB_DEPOSIT_CAP + 164n);
    expect(projected.apyPercent).toBe(system.apyPercent);
  });

  it("keeps a sell the bot fills pending, dated, and collects one it refuses", () => {
    const sell = (
      byte: string,
      ratio: { ckbScale: bigint; udtScale: bigint },
    ): OrderGroup =>
      makeOrderGroup({
        ownerLock: script("11"),
        txHashByte: byte,
        ratio,
        isCkb2Udt: false,
        udtValue: 10n ** 10n,
      }).group;
    // Priced past par the bot takes it whole; at half par it never does.
    const matchable = sell("71", { ckbScale: 2n, udtScale: 1n });
    const refused = sell("72", { ckbScale: 1n, udtScale: 2n });
    const projected = projectState(
      state({ tip: headerLike(0n, { timestamp: 1000n }) }),
      {
        capacityCells: [],
        nativeUdtCells: [],
        receipts: [],
        withdrawalGroups: [],
      },
      [matchable, refused],
      script("11"),
    );

    // Working capital covers it on an empty book: ten minutes from the tip.
    expect(internalsOf(projected).availableOrders).toEqual([refused]);
    expect(projected.positions.map(({ readyAt }) => readyAt)).toEqual([
      1000n + 600_000n,
      1000n,
    ]);
  });
});
