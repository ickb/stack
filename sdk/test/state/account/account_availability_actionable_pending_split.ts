import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ICKB_LOGIC } from "../../../src/constants.ts";
import {
  MAX_COLLECTED_ORDERS,
  MAX_OFFERED_ICKB_CELLS,
  MAX_OFFERED_PLAIN_CELLS,
  MAX_OFFERED_RECEIPTS,
  maxBuyCkb,
  projectState,
  sumCkb,
  sumUdt,
} from "../../../src/conversion/projection.ts";
import type {
  AccountState,
  State,
  StateInternals,
  SystemState,
} from "../../../src/conversion/types.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../../../src/dao.ts";
import { internalsOf } from "../../../src/internal.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import {
  CELL_INPUT_SERIALIZED_SIZE,
  EMPTY_WITNESS_SERIALIZATION_SIZE,
} from "../../../src/order/fee.ts";
import {
  makeOrderGroup,
  projectionOrderGroup,
} from "../../conversion/planning/support/sdk_order_support.ts";
import {
  nativeUdtCell,
  plainCapacityCell,
  readyWithdrawalGroup,
  receiptCell,
  receiptValue,
  withdrawalValue,
} from "../../conversion/withdrawal_quotes/support/sdk_cell_support.ts";
import { fillableBuyer, HALF_PRICE } from "../../estimate/support/estimate_support.ts";
import { baseTip, state } from "../../transaction/base/support/sdk_core_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const EMPTY_ACCOUNT: AccountState = {
  capacityCells: [],
  nativeUdtCells: [],
  receipts: [],
  withdrawalGroups: [],
};

/** The projection's public fields and its internals, side by side. */
function project(
  account: Partial<AccountState>,
  orders: OrderGroup[] = [],
): State & StateInternals {
  const projected = projectState(
    state(),
    { ...EMPTY_ACCOUNT, ...account },
    orders,
    script("11"),
  );
  // The public fields last: the fixture system lends the internals its own.
  return { ...internalsOf(projected), ...projected };
}

describe("projectState account values", () => {
  it("splits actionable and pending account value", () => {
    const nativeCkb = ccc.fixedPointFrom(50);
    const readyWithdrawal = withdrawalValue({
      ckbValue: 11n,
      udtValue: 13n,
      isReady: true,
      byte: "32",
    });
    const pendingWithdrawal = withdrawalValue({
      ckbValue: 17n,
      udtValue: 19n,
      isReady: false,
      byte: "33",
    });
    const availableOrder = projectionOrderGroup({
      ckbValue: 23n,
      udtValue: 29n,
      isDualRatio: false,
      isMatchable: false,
    });
    // A sell past par: the bot takes it whole, so it stays on the book.
    const pendingOrder = makeOrderGroup({
      ownerLock: script("11"),
      txHashByte: "71",
      ratio: { ckbScale: 2n, udtScale: 1n },
      isCkb2Udt: false,
      udtValue: 10n ** 10n,
    }).group;
    const nativeUdt = nativeUdtCell(7n, { capacity: 5n });

    const projection = project(
      {
        capacityCells: [plainCapacityCell(nativeCkb)],
        nativeUdtCells: [nativeUdt],
        receipts: [receiptValue(41n, 43n)],
        withdrawalGroups: [readyWithdrawal, pendingWithdrawal],
      },
      [availableOrder, pendingOrder],
    );

    expect(projection.readyWithdrawals).toEqual([readyWithdrawal]);
    expect(projection.pendingWithdrawals).toEqual([pendingWithdrawal]);
    expect(projection.availableOrders).toEqual([availableOrder]);
    expect(projection.pendingOrders).toEqual([pendingOrder]);
    const liquidCkb = nativeCkb + nativeUdt.cellOutput.capacity;
    expect(projection.ckbNative).toBe(liquidCkb);
    expect(projection.ickbNative).toBe(7n);
    expect(projection.ckbAvailable).toBe(liquidCkb + 41n + 11n + 23n);
    expect(projection.ickbAvailable).toBe(7n + 43n + 29n);
    // What the wallet showed beside its native figures: the available less the native.
    expect(projection.ckbCollectable).toBe(41n + 11n + 23n);
    expect(projection.ickbCollectable).toBe(43n + 29n);
    // The withdrawal's iCKB is not the account's: only the pending order's counts.
    expect(projection.ckbConverting).toBe(17n + pendingOrder.ckbValue);
    expect(projection.ickbConverting).toBe(pendingOrder.udtValue);
  });

  it("names the cell space of what is collectable, as the build values the cells it creates", () => {
    const lock = script("11");
    const receipt = receiptCell("31", lock, ICKB_LOGIC, baseTip);
    const withdrawal = readyWithdrawalGroup({
      ownerLock: lock,
      depositHeader: baseTip,
      withdrawalHeader: baseTip,
    });
    // A buy at par: the bot takes it whole in neither direction, so it is collected.
    const {
      group: order,
      orderCell,
      masterCell,
    } = makeOrderGroup({
      ownerLock: lock,
      txHashByte: "72",
    });
    // A sell past par stays on the book: its cell space is converting, not collectable.
    const pendingOrder = makeOrderGroup({
      ownerLock: lock,
      txHashByte: "73",
      ratio: { ckbScale: 2n, udtScale: 1n },
      isCkb2Udt: false,
      udtValue: 10n ** 10n,
    }).group;

    const projection = project({ receipts: [receipt], withdrawalGroups: [withdrawal] }, [
      order,
      pendingOrder,
    ]);

    expect(projection.availableOrders).toEqual([order]);
    // The receipt, the owner cell and the master whole; the order cell its occupied part.
    const cellSpace =
      receipt.cell.cellOutput.capacity +
      withdrawal.owner.cellOutput.capacity +
      ccc.fixedPointFrom(orderCell.occupiedSize) +
      masterCell.cellOutput.capacity;
    expect(projection.cellSpaceCollectable).toBe(cellSpace);
    // The rest of the collectable CKB is what the withdrawal and the order yield.
    expect(projection.ckbCollectable - cellSpace).toBe(
      withdrawal.owned.ckbValue + order.order.ckbUnoccupied,
    );
  });

  it("keeps ready as many matured withdrawals as the deployed script addresses, receipts aside", () => {
    const matured = Array.from({ length: DAO_HEADER_INDEX_LIMIT + 1 }, () =>
      withdrawalValue({ ckbValue: 11n, udtValue: 13n, isReady: true, byte: "32" }),
    );

    const projection = project({
      receipts: [receiptValue(41n, 43n)],
      withdrawalGroups: matured,
    });

    // The withdrawals' deposit headers go first, so the receipt costs no slot; the last
    // withdrawal waits a turn.
    expect(projection.readyWithdrawals).toHaveLength(DAO_HEADER_INDEX_LIMIT);
    expect(projection.pendingWithdrawals).toHaveLength(1);
    expect(projection.ckbAvailable).toBe(41n + 11n * BigInt(DAO_HEADER_INDEX_LIMIT));
    expect(projection.ckbConverting).toBe(11n);
  });

  it("has something to collect from any of its three sources, and nothing from liquid cells", () => {
    const sources: Array<Partial<AccountState>> = [
      { receipts: [receiptValue(41n, 43n)] },
      {
        withdrawalGroups: [
          withdrawalValue({ ckbValue: 11n, udtValue: 13n, isReady: true, byte: "32" }),
        ],
      },
    ];
    for (const account of sources) {
      expect(project(account).hasCollectable).toBe(true);
    }
    const order = projectionOrderGroup({
      ckbValue: 23n,
      udtValue: 29n,
      isDualRatio: false,
      isMatchable: false,
    });
    expect(project({}, [order]).hasCollectable).toBe(true);

    // A pending withdrawal and liquid cells are not collectable: a collection would only
    // compact the account.
    expect(
      project({
        capacityCells: [plainCapacityCell(ccc.fixedPointFrom(50))],
        nativeUdtCells: [nativeUdtCell(7n)],
        withdrawalGroups: [
          withdrawalValue({ ckbValue: 17n, udtValue: 19n, isReady: false, byte: "33" }),
        ],
      }).hasCollectable,
    ).toBe(false);
  });

  it("offers one transaction its share of each kind, largest first, and counts it all", () => {
    const ckb = (index: number): bigint => ccc.fixedPointFrom(index + 1);
    const plain = Array.from({ length: MAX_OFFERED_PLAIN_CELLS + 4 }, (_, index) =>
      plainCapacityCell(ckb(index)),
    );
    const capacity = ccc.fixedPointFrom(143);
    // Three real iCKB cells, then 2,000 empty ones a third party sent the account.
    const ickb = [
      ...[10n, 100n, 50n].map((amount) => nativeUdtCell(amount, { capacity })),
      ...Array.from({ length: 2000 }, () => nativeUdtCell(0n, { capacity })),
    ];
    const receipts = Array.from({ length: MAX_OFFERED_RECEIPTS + 2 }, (_, index) =>
      receiptValue(ckb(index), BigInt(index + 1)),
    );
    const withdrawals = Array.from({ length: DAO_HEADER_INDEX_LIMIT + 2 }, (_, index) =>
      withdrawalValue({ ckbValue: ckb(index), isReady: true, byte: "32" }),
    );
    const orders = Array.from({ length: MAX_COLLECTED_ORDERS + 2 }, (_, index) =>
      projectionOrderGroup({
        ckbValue: ckb(index),
        udtValue: BigInt(index + 1),
        isDualRatio: false,
        isMatchable: false,
      }),
    );
    const account = {
      capacityCells: plain,
      nativeUdtCells: ickb,
      receipts,
      withdrawalGroups: withdrawals,
    };

    const projection = project(account, orders);

    // Each kind's share, the largest first: the smallest of each wait, dust last.
    const offeredPlain = plain.slice(4).toReversed();
    const offeredIckb = projection.cells.slice(MAX_OFFERED_PLAIN_CELLS);
    expect(projection.cells.slice(0, MAX_OFFERED_PLAIN_CELLS)).toEqual(offeredPlain);
    expect(offeredIckb).toHaveLength(MAX_OFFERED_ICKB_CELLS);
    expect(
      offeredIckb.slice(0, 4).map((cell) => ccc.udtBalanceFrom(cell.outputData)),
    ).toEqual([100n, 50n, 10n, 0n]);
    expect(projection.receipts).toEqual(receipts.slice(2).toReversed());
    expect(projection.readyWithdrawals).toEqual(withdrawals.slice(2).toReversed());
    expect(projection.pendingWithdrawals).toEqual(withdrawals.slice(0, 2).toReversed());
    expect(projection.availableOrders).toEqual(orders.slice(2).toReversed());
    expect(projection.pendingOrders).toEqual(orders.slice(0, 2).toReversed());
    // The balances count everything the account owns, offered or not.
    const ckbNative =
      sumCkb(plain.map(({ cellOutput }) => ({ ckbValue: cellOutput.capacity }))) +
      capacity * BigInt(ickb.length);
    expect(projection.ckbNative).toBe(ckbNative);
    expect(projection.ickbNative).toBe(160n);
    expect(projection.ckbAvailable).toBe(
      ckbNative +
        sumCkb(receipts) +
        sumCkb(projection.readyWithdrawals) +
        sumCkb(projection.availableOrders),
    );
    expect(projection.ickbAvailable).toBe(
      160n + sumUdt(receipts) + sumUdt(projection.availableOrders),
    );
    // The Maxes count only the shares: an account holding just them has the same ones.
    const offered = project(
      {
        capacityCells: offeredPlain,
        nativeUdtCells: offeredIckb,
        receipts: projection.receipts,
        withdrawalGroups: projection.readyWithdrawals,
      },
      projection.availableOrders,
    );
    expect(projection.ckbConvertible).toBe(offered.ckbConvertible);
    expect(projection.ickbConvertible).toBe(offered.ickbConvertible);
    expect(projection.ickbConvertible).toBe(
      160n + sumUdt(projection.receipts) + sumUdt(projection.availableOrders),
    );
    expect(projection.ickbConvertible).toBeLessThan(projection.ickbAvailable);
  });

  it("sets aside, from the CKB Max, the fee of each offered input and its header deps", () => {
    // At 1,000 shannons a kB, a byte of fee is a shannon.
    const system = state({ feeRate: 1000n });
    const input = BigInt(CELL_INPUT_SERIALIZED_SIZE + EMPTY_WITNESS_SERIALIZATION_SIZE);
    const header = 32n;
    // Above a plain cell's occupied 61 CKB, which CCC would raise it to.
    const value = ccc.fixedPointFrom(100);
    const max = (account: Partial<AccountState>, orders: OrderGroup[] = []): bigint =>
      projectState(
        system,
        {
          ...EMPTY_ACCOUNT,
          capacityCells: [plainCapacityCell(ccc.fixedPointFrom(1000))],
          ...account,
        },
        orders,
        script("11"),
      ).ckbConvertible;
    const base = max({});

    // The order-only shape's 440 occupied CKB, the 1 CKB margin, and a byte of fee each for
    // the fixed 2,000, the input's 52, the four outputs' 712 and the tip's header dep.
    expect(base).toBe(
      ccc.fixedPointFrom(1000 - 440 - 1) - (2000n + input + 712n + header),
    );

    expect(
      max({
        capacityCells: [
          plainCapacityCell(ccc.fixedPointFrom(1000)),
          plainCapacityCell(value),
        ],
      }),
    ).toBe(base + value - input);
    expect(max({ receipts: [receiptValue(value, 0n)] })).toBe(
      base + value - input - header,
    );
    expect(
      max({
        withdrawalGroups: [
          withdrawalValue({ ckbValue: value, isReady: true, byte: "32" }),
        ],
      }),
      // Its request's witness names its deposit header: 28 bytes past an empty one.
    ).toBe(base + value - 2n * (input + header) - 28n);
    const order = projectionOrderGroup({
      ckbValue: value,
      udtValue: 0n,
      isDualRatio: false,
      isMatchable: false,
    });
    expect(max({}, [order])).toBe(base + value - 2n * input);
  });

  it("stops the CKB Max, for wallet and bot alike, at the read's buy limit less own buys still filling", () => {
    const limit = ccc.fixedPointFrom(10_000_000);
    const own = fillableBuyer();
    const projectWith = (system: SystemState): State =>
      projectState(
        system,
        { ...EMPTY_ACCOUNT, capacityCells: [plainCapacityCell(2n * limit)] },
        [own],
        script("11"),
      );
    const limited = projectWith(state({ buyLimitCkb: limit }));
    // A read without a limit, the bot's, spends what one transaction can.
    const unlimited = projectWith(state());

    expect(limited.ckbConvertible).toBe(limit - own.order.ckbUnoccupied);
    expect(internalsOf(limited).ckbConvertible).toBe(limited.ckbConvertible);
    expect(unlimited.ckbConvertible).toBeGreaterThan(limit);
    expect(internalsOf(unlimited).ckbConvertible).toBe(unlimited.ckbConvertible);
  });

  it("leaves the next buy what the wallet's own buys the bot would still fill have not taken", () => {
    const limit = ccc.fixedPointFrom(10_000_000);
    const read = (pendingOrders: OrderGroup[]): bigint | undefined =>
      maxBuyCkb(state({ buyLimitCkb: limit, pendingOrders }));
    // One the bot fills, and one priced under the bot's cost, which is collected instead.
    const own = [fillableBuyer(), fillableBuyer(10n ** 13n, HALF_PRICE)];

    expect(read(own)).toBe(limit - 10n ** 13n);
    expect(read([fillableBuyer(limit + 1n)])).toBe(0n);
    expect(maxBuyCkb(state())).toBeUndefined();
  });

  it("collects the most valuable orders first, their iCKB valued at the ratio", () => {
    const order = (ckbValue: bigint, udtValue: bigint): OrderGroup =>
      projectionOrderGroup({
        ckbValue,
        udtValue,
        isDualRatio: false,
        isMatchable: false,
      });
    const mostlyIckb = order(10n, 100n);
    const allCkb = order(50n, 0n);

    expect(project({}, [allCkb, mostlyIckb]).availableOrders).toEqual([
      mostlyIckb,
      allCkb,
    ]);
  });

  it("does not count withdrawal UDT as available or pending iCKB", () => {
    const nativeUdt = nativeUdtCell(7n, { byte: "45" });

    const projection = project({
      nativeUdtCells: [nativeUdt],
      withdrawalGroups: [
        withdrawalValue({ ckbValue: 11n, udtValue: 13n, isReady: true, byte: "34" }),
        withdrawalValue({ ckbValue: 17n, udtValue: 19n, isReady: false, byte: "35" }),
      ],
    });

    expect(projection.ckbAvailable).toBe(nativeUdt.cellOutput.capacity + 11n);
    expect(projection.ckbConverting).toBe(17n);
    expect(projection.ickbAvailable).toBe(7n);
    expect(projection.ickbConverting).toBe(0n);
  });
});
