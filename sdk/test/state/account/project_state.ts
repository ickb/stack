import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBaseTransaction } from "../../../src/build.ts";
import { projectState } from "../../../src/conversion/projection.ts";
import { internalsOf } from "../../../src/internal.ts";
import { projectionOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";
import { state } from "../../transaction/base/support/sdk_core_support.ts";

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
});
