import { ccc } from "@ckb-ccc/core";
import { byte32FromByte, defined, FRESH_BLOCK, script } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { OrderCell } from "../../src/order/cells.ts";
import { Info } from "../../src/order/info.ts";
import { OrderData } from "../../src/order/order_data.ts";
import { Ratio } from "../../src/order/ratio.ts";
import { Relative } from "../../src/order/relative.ts";
import { resolvedOrderGroup } from "./matching/support/order_match_helpers.ts";
import { makeOrderCell } from "./matching/support/order_order_helpers.ts";

const ORDER_SCRIPT = script("11");
const UDT_SCRIPT = script("22");
const OWNER_LOCK = script("33");

describe("order entity validation", () => {
  it("validates relative pointers and order data", () => {
    const relative = Relative.create(1n);
    const invalidRelative = Relative.from({ padding: new Uint8Array([1]), distance: 1n });
    const info = Info.create(true, { ckbScale: 1n, udtScale: 1n });
    const data = OrderData.from({
      udtValue: 10n,
      master: { type: "relative", value: relative },
      info,
    });

    expect(() => {
      relative.validate();
    }).not.toThrow();
    expect(() => {
      invalidRelative.validate();
    }).toThrow("Relative master invalid, non standard padding");
    expect(() => {
      data.validate();
    }).not.toThrow();
    // An entity normalizes to itself.
    expect(OrderData.from(data)).toBe(data);
    expect(Relative.from(relative)).toBe(relative);
    expect(
      data.getMaster(ccc.OutPoint.from({ txHash: byte32FromByte("44"), index: 1n }))
        .index,
    ).toBe(2n);
    for (const padding of [
      new Uint8Array(31),
      Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 1 : 0)),
    ]) {
      expect(() => {
        Relative.from({ padding, distance: 1n }).validate();
      }).toThrow("Relative master invalid, non standard padding");
    }
    expect(() => {
      OrderData.from({
        udtValue: 10n,
        master: { type: "relative", value: invalidRelative },
        info,
      }).validate();
    }).toThrow("Relative master invalid");
    const invalidOutPoint = ccc.OutPoint.from({
      txHash: byte32FromByte("77"),
      index: 0n,
    });
    invalidOutPoint.index = -1n;
    expect(() => {
      new OrderData(1n, { type: "absolute", value: invalidOutPoint }, info).validate();
    }).toThrow("OutPoint invalid");
    const longOutPoint = ccc.OutPoint.from({
      txHash: `${byte32FromByte("77")}00`,
      index: 0n,
    });
    expect(() => {
      new OrderData(1n, { type: "absolute", value: longOutPoint }, info).validate();
    }).toThrow("OutPoint invalid");
  });

  it("validates order info combinations and comparisons", () => {
    const ckbToUdt = Ratio.from({ ckbScale: 3n, udtScale: 1n });
    const udtToCkb = Ratio.from({ ckbScale: 3n, udtScale: 1n });
    const dual = Info.from({ ckbToUdt, udtToCkb, ckbMinMatchLog: 2 });

    expect(() => {
      dual.validate();
    }).not.toThrow();
    expect(dual.isDualRatio()).toBe(true);
    expect(dual.getCkbMinMatch()).toBe(4n);
    expect(dual.ckbToUdt.compare(Ratio.from({ ckbScale: 4n, udtScale: 1n }))).toBe(-1);
    expect(Ratio.from({ ckbScale: 2n, udtScale: 1n }).compare(dual.udtToCkb)).toBe(-1);
    // 64 is the largest log the order accepts, 65 the smallest it refuses.
    expect(() => {
      Info.from({ ckbToUdt, udtToCkb, ckbMinMatchLog: 64 }).validate();
    }).not.toThrow();
    expect(() => {
      Info.from({ ckbToUdt, udtToCkb, ckbMinMatchLog: 65 }).validate();
    }).toThrow("ckbMinMatchLog invalid");
    expect(() => {
      Info.from({
        ckbToUdt: Ratio.empty(),
        udtToCkb: Ratio.empty(),
        ckbMinMatchLog: 0,
      }).validate();
    }).toThrow("ckbToUdt is Empty");
    expect(() => {
      Info.from({
        ckbToUdt: Ratio.from({ ckbScale: 1n, udtScale: 0n }),
        udtToCkb: Ratio.empty(),
        ckbMinMatchLog: 0,
      }).validate();
    }).toThrow("Ratio invalid");
    expect(() => {
      Info.from({
        ckbToUdt: Ratio.from({ ckbScale: 1n, udtScale: 0n }),
        udtToCkb: Ratio.from({ ckbScale: 1n, udtScale: 1n }),
        ckbMinMatchLog: 0,
      }).validate();
    }).toThrow("Ratio invalid");
    expect(() => {
      Info.from({
        ckbToUdt: Ratio.from({ ckbScale: 1n, udtScale: 1n }),
        udtToCkb: Ratio.from({ ckbScale: 0n, udtScale: 1n }),
        ckbMinMatchLog: 0,
      }).validate();
    }).toThrow("Ratio invalid");
    expect(() => {
      Info.from({
        ckbToUdt: Ratio.from({ ckbScale: 1n, udtScale: 10n }),
        udtToCkb: Ratio.from({ ckbScale: 1n, udtScale: 1n }),
        ckbMinMatchLog: 0,
      }).validate();
    }).toThrow("allow order value to be extracted");
  });
});

describe("order entity wire bounds", () => {
  it("enforces the semantic Info integer range", () => {
    for (const ckbMinMatchLog of [-1, 65, 0.5, NaN]) {
      const info = Info.from({
        ckbToUdt: { ckbScale: 1n, udtScale: 1n },
        udtToCkb: Ratio.empty(),
        ckbMinMatchLog,
      });
      expect(() => {
        info.validate();
      }).toThrow("ckbMinMatchLog invalid");
    }
  });
});

describe("order cells", () => {
  it("exposes order and master values, matchability, and ownership", () => {
    const order = orderCell({
      ckbValue: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 1n, udtScale: 1n }),
    });
    // A filled buy holds only UDT; a filled sell holds only CKB.
    const bought = orderCell({
      ckbValue: 0n,
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 1n, udtScale: 1n }),
    });
    const sold = orderCell({
      ckbValue: ccc.fixedPointFrom(1000),
      udtValue: 0n,
      info: Info.create(false, { ckbScale: 1n, udtScale: 1n }),
    });
    const master = masterCell();
    const group = resolvedOrderGroup(order);

    expect(order.ckbValue).toBe(order.cell.cellOutput.capacity);
    expect(order.udtValue).toBe(10n);
    expect(order.data.info.isDualRatio()).toBe(false);
    expect(order.isMatchable()).toBe(true);
    for (const fulfilled of [bought, sold]) {
      expect(fulfilled.isMatchable()).toBe(false);
    }
    expect(group.ckbValue).toBe(
      order.cell.cellOutput.capacity + master.cellOutput.capacity,
    );
    expect(group.udtValue).toBe(order.data.udtValue);
    expect(group.isOwner(group.master.cellOutput.lock)).toBe(true);
    expect(group.isOwner(script("99"))).toBe(false);
    expect(group.isOwner(script("99"), group.master.cellOutput.lock)).toBe(true);
  });

  it("values each direction at its own ratio", () => {
    const valued = (info: Info): [bigint, bigint] => {
      const order = makeOrderCell({
        ckbUnoccupied: 5n,
        udtValue: 7n,
        info,
        master: { type: "absolute", value: { txHash: byte32FromByte("66"), index: 1n } },
        outPoint: { txHash: byte32FromByte("55"), index: 0n },
      });
      return [order.absTotal, order.absProgress];
    };
    const buy = { ckbScale: 5n, udtScale: 2n };
    const sell = { ckbScale: 3n, udtScale: 2n };

    // 5 * 5 + 7 * 2, of which the UDT already bought is 7 * 2.
    expect(valued(Info.create(true, buy))).toEqual([39n, 14n]);
    // 5 * 3 + 7 * 2, of which the CKB already sold is 5 * 3.
    expect(valued(Info.create(false, sell))).toEqual([29n, 15n]);
  });

  it("parses order data that fails validation as no order", () => {
    const cell = orderCell({ ckbValue: 1000n, udtValue: 10n }).cell;
    cell.outputData = ccc.hexFrom(
      OrderData.from({
        udtValue: 10n,
        master: {
          type: "absolute",
          value: { txHash: byte32FromByte("66"), index: 1n },
        },
        info: Info.from({
          ckbToUdt: Ratio.empty(),
          udtToCkb: Ratio.empty(),
          ckbMinMatchLog: 0,
        }),
      }).toBytes(),
    );

    expect(OrderCell.tryFrom(cell, FRESH_BLOCK)).toBeUndefined();
  });
});

describe("order descendant values", () => {
  it("validates descendant value invariants", () => {
    const origin = orderCell({
      ckbValue: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      mint: true,
      outPointIndex: 0n,
    });
    const wrongInfo = orderCell({
      ckbValue: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 2n, udtScale: 1n }),
      outPointIndex: 1n,
    });
    const lowerTotal = orderCell({
      ckbValue: ccc.fixedPointFrom(500),
      udtValue: 10n,
      outPointIndex: 1n,
    });
    const udtInfo = Info.create(false, { ckbScale: 1n, udtScale: 1n });
    const udtOrigin = orderCell({
      ckbValue: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: udtInfo,
      mint: true,
      outPointIndex: 3n,
    });
    const lowerProgress = orderCell({
      ckbValue: ccc.fixedPointFrom(500),
      udtValue: ccc.fixedPointFrom(1000),
      info: udtInfo,
      outPointIndex: 4n,
    });

    expect(origin.isValid(wrongInfo)).toBe(false);
    expect(origin.isValid(lowerTotal)).toBe(false);
    expect(udtOrigin.isValid(lowerProgress)).toBe(false);
  });
});

function orderCell(options: {
  ckbValue: bigint;
  udtValue: bigint;
  info?: Info;
  lock?: ccc.Script;
  udtScript?: ccc.Script;
  masterIndex?: bigint;
  mint?: boolean;
  outPointIndex?: bigint;
}): OrderCell {
  const info = options.info ?? Info.create(true, { ckbScale: 1n, udtScale: 1n });
  const index = options.outPointIndex ?? 0n;
  const masterIndex = options.masterIndex ?? 1n;
  const cell = ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(options.mint === true ? "66" : "55"), index },
    cellOutput: {
      capacity: options.ckbValue,
      lock: options.lock ?? ORDER_SCRIPT,
      type: options.udtScript ?? UDT_SCRIPT,
    },
    outputData: OrderData.from({
      udtValue: options.udtValue,
      master:
        options.mint === true
          ? { type: "relative", value: Relative.create(masterIndex - index) }
          : {
              type: "absolute",
              value: { txHash: byte32FromByte("66"), index: masterIndex },
            },
      info,
    }).toBytes(),
  });
  return defined(OrderCell.tryFrom(cell, FRESH_BLOCK));
}

function masterCell(options?: { index?: bigint; type?: ccc.Script }): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte("66"), index: options?.index ?? 1n },
    cellOutput: { capacity: 61n, lock: OWNER_LOCK, type: options?.type ?? ORDER_SCRIPT },
    outputData: "0x",
  });
}
