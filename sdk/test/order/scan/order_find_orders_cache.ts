import { ccc } from "@ckb-ccc/core";
import { byte32FromByte, StubClient, type StubCell } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { findOrders } from "../../../src/order/order.ts";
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

  it("keeps a master whose descendant orders tie", async () => {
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

    expect(groups.map(({ order }) => order.cell.outPoint)).toEqual([
      firstOrder.cell.outPoint,
    ]);
  });
});
