import { ccc } from "@ckb-ccc/core";
import { byte32FromByte } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { findOrders, mintOrderOf } from "../../../src/order/order.ts";
import { Relative } from "../../../src/order/relative.ts";
import {
  absoluteOrderCell,
  directionalInfo,
  makeOrderCell,
} from "../matching/support/order_order_helpers.ts";
import {
  masterCell,
  originLookupClient,
  OWNER_LOCK,
  transactionWithOutputs,
} from "./support/order_scan_helpers.ts";

describe("findOrders provenance", () => {
  it("skips a group whose master the creating transaction left untyped", async () => {
    // The scan answer claims the order type; the hash-checked body says otherwise.
    const originMaster = { txHash: byte32FromByte("6e"), index: 1n };
    const origin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "relative", value: Relative.create(1n) },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const originTransaction = ccc.Transaction.default();
    originTransaction.outputs.push(
      origin.cell.cellOutput,
      ccc.CellOutput.from({ capacity: ccc.fixedPointFrom(61), lock: OWNER_LOCK }),
    );
    originTransaction.outputsData.push(origin.cell.outputData, "0x");
    const client = originLookupClient({
      liveOrder: absoluteOrderCell({
        master: originMaster,
        outPointByte: "6f",
        info: directionalInfo(),
      }).cell,
      liveMaster,
      originMasterTxHash: originMaster.txHash,
      originTransaction,
    });

    await expect(findOrders(client)).resolves.toEqual([]);
  });

  it("skips a master whose mint validates none of its orders", async () => {
    const originMaster = { txHash: byte32FromByte("71"), index: 1n };
    const origin = makeOrderCell({
      ckbUnoccupied: ccc.fixedPointFrom(100),
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "relative", value: Relative.create(1n) },
      outPoint: { txHash: originMaster.txHash, index: 0n },
    });
    const liveMaster = masterCell(originMaster);
    const client = originLookupClient({
      liveOrder: makeOrderCell({
        ckbUnoccupied: ccc.fixedPointFrom(50),
        udtValue: 0n,
        info: directionalInfo(),
        master: { type: "absolute", value: originMaster },
        outPoint: { txHash: byte32FromByte("72"), index: 0n },
      }).cell,
      liveMaster,
      originMasterTxHash: originMaster.txHash,
      originTransaction: transactionWithOutputs([origin.cell, liveMaster]),
    });

    await expect(findOrders(client)).resolves.toEqual([]);
  });

  it("finds no mint for a master past the transaction's outputs", () => {
    const tx = transactionWithOutputs([
      masterCell({ txHash: byte32FromByte("70"), index: 0n }),
    ]);

    expect(
      mintOrderOf(tx, ccc.OutPoint.from({ txHash: tx.hash(), index: 5n }), 0n),
    ).toBeUndefined();
  });
});
