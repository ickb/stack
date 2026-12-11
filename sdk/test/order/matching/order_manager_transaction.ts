import { ccc } from "@ckb-ccc/core";
import { byte32FromByte, capacityCell, script } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { ORDER } from "../../../src/constants.ts";
import { Info } from "../../../src/order/info.ts";
import { addMatch, isOrder, melt, mint } from "../../../src/order/order.ts";
import { Ratio } from "../../../src/order/ratio.ts";
import { resolvedOrderGroup } from "./support/order_match_helpers.ts";
import { makeOrderCell } from "./support/order_order_helpers.ts";

const OWNER_LOCK = script("33");

describe("order no-op transaction helpers", () => {
  it("recognizes master cells and handles no-op matches and melts", () => {
    const master = masterCell();
    const order = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 1n, udtScale: 1n }),
      master: { type: "absolute", value: { txHash: byte32FromByte("66"), index: 1n } },
      outPoint: { txHash: byte32FromByte("55"), index: 0n },
    });

    expect(isOrder(order.cell)).toBe(true);
    expect(isOrder(master)).toBe(false);
    expect(isOrder(capacityCell(61n, ORDER, "57"))).toBe(false);
    const empty = ccc.Transaction.default().toBytes();
    expect(
      addMatch(ccc.Transaction.default(), {
        ckbDelta: 0n,
        udtDelta: 0n,
        partials: [],
      }).toBytes(),
    ).toEqual(empty);
    expect(melt(ccc.Transaction.default(), []).toBytes()).toEqual(empty);
  });
});

describe("order match and melt transaction helpers", () => {
  registerMintTransactionValidationTests();
  registerMatchAccountingValidationTests();
  registerMatchPartialValidationTests();
});

function registerMintTransactionValidationTests(): void {
  it("fails closed if mint output append cannot be observed", () => {
    expect(() => {
      mint(
        new UnobservableOutputTransaction(),
        OWNER_LOCK,
        Info.create(true, { ckbScale: 1n, udtScale: 1n }),
        {
          ckbValue: 1n,
          udtValue: 1n,
        },
      );
    }).toThrow("Failed to append order output");
  });

  it("rejects invalid mint data before adding order outputs", () => {
    const info = Info.create(true, { ckbScale: 1n, udtScale: 1n });

    expect(() =>
      mint(ccc.Transaction.default(), OWNER_LOCK, info, {
        ckbValue: -1n,
        udtValue: 1n,
      }),
    ).toThrow("ckbValue invalid, negative");
    expect(() =>
      mint(ccc.Transaction.default(), OWNER_LOCK, info, {
        ckbValue: 1n,
        udtValue: -1n,
      }),
    ).toThrow("struct.udtValue - NumLike out of uint128 bounds");
    expect(() =>
      mint(
        ccc.Transaction.default(),
        OWNER_LOCK,
        Info.from({
          ckbToUdt: Ratio.empty(),
          udtToCkb: Ratio.empty(),
          ckbMinMatchLog: 0,
        }),
        { ckbValue: 1n, udtValue: 1n },
      ),
    ).toThrow("ckbToUdt is Empty, but udtToCkb is not Populated");
  });
}

function registerMatchAccountingValidationTests(): void {
  it("rejects mismatched aggregate deltas without mutating the transaction", () => {
    const order = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 1n, udtScale: 1n }),
      master: { type: "absolute", value: { txHash: byte32FromByte("66"), index: 1n } },
      outPoint: { txHash: byte32FromByte("53"), index: 0n },
    });
    const tx = ccc.Transaction.default();
    const before = tx.toBytes();

    for (const [ckbDelta, udtDelta] of [
      [1n, 0n],
      [0n, 1n],
    ] as const) {
      expect(() =>
        addMatch(tx, {
          ckbDelta,
          udtDelta,
          partials: [
            {
              group: resolvedOrderGroup(order),
              ckbOut: order.ckbValue,
              udtOut: order.udtValue,
            },
          ],
        }),
      ).toThrow("Match deltas do not match partial order accounting");
    }
    expect(tx.toBytes()).toEqual(before);
  });
}

function registerMatchPartialValidationTests(): void {
  it("rejects fabricated match partials", () => {
    const order = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(1000),
      udtValue: 10n,
      info: Info.create(true, { ckbScale: 1n, udtScale: 1n }),
      master: { type: "absolute", value: { txHash: byte32FromByte("66"), index: 1n } },
      outPoint: { txHash: byte32FromByte("55"), index: 0n },
    });
    const group = resolvedOrderGroup(order);

    expect(() =>
      addMatch(ccc.Transaction.default(), {
        ckbDelta: 0n,
        udtDelta: 0n,
        partials: [{ group, ckbOut: -1n, udtOut: order.udtValue }],
      }),
    ).toThrow("negative CKB output");
    // Only a negative amount is malformed here; the chain judges the capacity.
    expect(() =>
      addMatch(ccc.Transaction.default(), {
        ckbDelta: order.ckbValue,
        udtDelta: 0n,
        partials: [{ group, ckbOut: 0n, udtOut: order.udtValue }],
      }),
    ).not.toThrow();
    expect(() =>
      addMatch(ccc.Transaction.default(), {
        ckbDelta: 0n,
        udtDelta: 0n,
        partials: [{ group, ckbOut: order.ckbValue, udtOut: -1n }],
      }),
    ).toThrow("negative UDT output");
  });
}

function masterCell(): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte("66"), index: 1n },
    cellOutput: { capacity: 61n, lock: OWNER_LOCK, type: ORDER },
    outputData: "0x",
  });
}

class UnobservableOutputTransaction extends ccc.Transaction {
  constructor() {
    super(0n, [], [], [], [], [], []);
  }

  public override addOutput(_cellLike: ccc.CellAnyLike): number;
  public override addOutput(
    _outputLike: ccc.CellOutputLike,
    _outputDataLike?: ccc.BytesLike | null,
  ): number;
  public override addOutput(): number {
    return 0;
  }
}
