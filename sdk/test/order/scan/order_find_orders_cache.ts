import { ccc } from "@ckb-ccc/core";
import { byte32FromByte, StubClient, type StubCell } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { findOrders } from "../../../src/order/order.ts";
import { OrderData } from "../../../src/order/order_data.ts";
import { Relative } from "../../../src/order/relative.ts";
import type { GetTransactionReturn } from "../fixtures/order_constants.ts";
import {
  directionalInfo,
  makeOrderCell,
} from "../matching/support/order_order_helpers.ts";
import {
  masterCell,
  originLookupClient,
  transactionResponse,
  transactionWithOutputs,
} from "./support/order_scan_helpers.ts";

const ORDER_MANAGER_FIND_ORDERS_SUITE = "findOrders";

describe(ORDER_MANAGER_FIND_ORDERS_SUITE, () => {
  it("findOrigin skips parseable non-mint origins in the master transaction", async () => {
    const originMaster = { txHash: byte32FromByte("55"), index: 2n };
    const forgedOrigin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(200),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: originMaster.txHash, index: 1n },
    });
    const trueOrigin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: {
        type: "relative",
        value: Relative.create(2n),
      },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const liveOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("56"), index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const tx = transactionWithOutputs([trueOrigin.cell, forgedOrigin.cell, liveMaster]);
    const client = originLookupClient({
      liveOrder: liveOrder.cell,
      liveMaster,
      originMasterTxHash: originMaster.txHash,
      originTransaction: tx,
    });

    expect(trueOrigin.data.master.type).toBe("relative");
    if (trueOrigin.data.master.type !== "relative") {
      throw new Error("Expected relative master");
    }
    expect(trueOrigin.data.master.value.distance).toBe(2n);
    expect(trueOrigin.getMaster().eq(originMaster)).toBe(true);
    const groups = await findOrders(client);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.origin.cell.outPoint.eq(trueOrigin.cell.outPoint)).toBe(true);
  });

  it("round-trips non-zero relative master distances", () => {
    const encoded = OrderData.from({
      udtValue: 0n,
      master: {
        type: "relative",
        value: Relative.create(2n),
      },
      info: directionalInfo(),
    }).toBytes();

    const decoded = OrderData.decode(encoded);

    expect(decoded.master.type).toBe("relative");
    if (decoded.master.type !== "relative") {
      throw new Error("Expected relative master");
    }
    expect(decoded.master.value.distance).toBe(2n);
  });
});

describe(ORDER_MANAGER_FIND_ORDERS_SUITE, () => {
  it("findOrigin requires a minted origin in the master transaction", async () => {
    const originMaster = { txHash: byte32FromByte("65"), index: 1n };
    const fakeOrigin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const liveOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("67"), index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const tx = transactionWithOutputs([fakeOrigin.cell, liveMaster]);
    const client = originLookupClient({
      liveOrder: liveOrder.cell,
      liveMaster,
      originMasterTxHash: originMaster.txHash,
      originTransaction: tx,
    });

    const groups = await findOrders(client);

    expect(groups).toHaveLength(0);
  });
});

describe(ORDER_MANAGER_FIND_ORDERS_SUITE, () => {
  it("findOrigin fails closed for multiple minted origins in the master transaction", async () => {
    const originMaster = { txHash: byte32FromByte("66"), index: 2n };
    const firstOrigin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: {
        type: "relative",
        value: Relative.create(2n),
      },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const secondOrigin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: {
        type: "relative",
        value: Relative.create(1n),
      },
      outPoint: { txHash: originMaster.txHash, index: 1n },
    });
    const liveOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("68"), index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const tx = transactionWithOutputs([firstOrigin.cell, secondOrigin.cell, liveMaster]);
    const client = originLookupClient({
      liveOrder: liveOrder.cell,
      liveMaster,
      originMasterTxHash: originMaster.txHash,
      originTransaction: tx,
    });

    expect(firstOrigin.getMaster().eq(originMaster)).toBe(true);
    expect(secondOrigin.getMaster().eq(originMaster)).toBe(true);
    const groups = await findOrders(client);

    expect(groups).toHaveLength(0);
  });
});

describe(ORDER_MANAGER_FIND_ORDERS_SUITE, () => {
  it("reports a missing origin when the master transaction cannot be loaded", async () => {
    const originMaster = { txHash: byte32FromByte("61"), index: 1n };
    const liveOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("62"), index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const client = originLookupClient({
      liveOrder: liveOrder.cell,
      liveMaster,
      originMasterTxHash: byte32FromByte("ff"),
      originTransaction: ccc.Transaction.default(),
    });

    const groups = await findOrders(client);

    expect(groups).toHaveLength(0);
  });

  it("reports ambiguous descendant orders separately from missing descendants", async () => {
    const originMaster = { txHash: byte32FromByte("63"), index: 1n };
    const origin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "relative", value: Relative.create(1n) },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const firstOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("64"), index: 0n },
    });
    const secondOrder = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "absolute", value: originMaster },
      outPoint: { txHash: byte32FromByte("64"), index: 1n },
    });
    const liveMaster = masterCell(originMaster);
    const tx = transactionWithOutputs([origin.cell, liveMaster]);
    const client = new StubClient({
      cache: new ccc.ClientCacheMemory(),
      cells: (query): readonly StubCell[] =>
        query.script_type === "lock" ? [firstOrder.cell, secondOrder.cell] : [liveMaster],
      getTransaction: async (): GetTransactionReturn => {
        await Promise.resolve();
        return transactionResponse(tx);
      },
    });

    const groups = await findOrders(client);

    expect(groups).toHaveLength(0);
  });
});
