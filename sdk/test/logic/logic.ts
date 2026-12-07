import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import {
  byte32FromByte,
  headerLike,
  script,
  StubClient,
  type StubCell,
} from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { DAO, ICKB_LOGIC } from "../../src/constants.ts";
import { DAO_DEPOSIT_DATA } from "../../src/dao.ts";
import {
  decodeReceiptData,
  deposit,
  encodeReceiptData,
  findDeposits,
  isDeposit,
  isReceipt,
  receiptsFrom,
} from "../../src/logic.ts";
import { ickbValue } from "../../src/udt.ts";

function receiptCellOf(
  txHashByte: string,
  outputData: ccc.Hex,
  type = ICKB_LOGIC,
  lock = script("33"),
): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(txHashByte), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(100082), lock, type },
    outputData,
  });
}

function receiptData(
  depositQuantity: bigint,
  depositAmount = ccc.fixedPointFrom(100000),
): ccc.Hex {
  return ccc.hexFrom(encodeReceiptData({ depositQuantity, depositAmount }));
}

function depositCellOf(txHashByte: string, lock = ICKB_LOGIC, index = 0n): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(txHashByte), index },
    cellOutput: { capacity: ccc.fixedPointFrom(100082), lock, type: DAO },
    outputData: DAO_DEPOSIT_DATA,
  });
}

describe("receipt data", () => {
  it("matches the deployed receipt data wire format", () => {
    const encoded = encodeReceiptData({
      depositQuantity: 0x0102_0304n,
      depositAmount: 0x0102_0304_0506_0708n,
    });

    expect(encoded).toHaveLength(12);
    expect(ccc.hexFrom(encoded)).toBe("0x040302010807060504030201");

    const decoded = decodeReceiptData("0x040302010807060504030201aabbcc");
    expect(decoded.depositQuantity).toBe(0x0102_0304n);
    expect(decoded.depositAmount).toBe(0x0102_0304_0506_0708n);
  });
});

describe("deposit", () => {
  it("refuses a non-positive deposit quantity", () => {
    for (const quantity of [0, -1]) {
      expect(() =>
        deposit(
          ccc.Transaction.default(),
          quantity,
          ccc.fixedPointFrom(100082),
          script("44"),
        ),
      ).toThrow("iCKB deposit quantity must be a positive safe integer");
    }
  });

  it("keeps the protocol minimum and maximum on unoccupied capacity", () => {
    for (const capacity of [1082, 1000082]) {
      expect(() =>
        deposit(ccc.Transaction.default(), 1, ccc.fixedPointFrom(capacity), script("44")),
      ).not.toThrow();
    }
    expect(() =>
      deposit(ccc.Transaction.default(), 1, ccc.fixedPointFrom(1081), script("44")),
    ).toThrow("iCKB deposit minimum is 1000 CKB free capacity");
    expect(() =>
      deposit(ccc.Transaction.default(), 1, ccc.fixedPointFrom(1000083), script("44")),
    ).toThrow("iCKB deposit maximum is 1000000 CKB free capacity");
  });

  it("rejects non-safe-integer deposit quantities before allocation", () => {
    expect(() =>
      deposit(ccc.Transaction.default(), 1.5, ccc.fixedPointFrom(100082), script("44")),
    ).toThrow("iCKB deposit quantity must be a positive safe integer");
  });
});

describe("iCKB Logic cell shapes", () => {
  it("identifies receipts and DAO deposits locked by the logic script", () => {
    expect(isDeposit(depositCellOf("44"))).toBe(true);
    expect(isDeposit(depositCellOf("55", script("33")))).toBe(false);
    expect(isReceipt(receiptCellOf("66", receiptData(1n)))).toBe(true);
    expect(isReceipt(receiptCellOf("77", "0x1234"))).toBe(false);
    expect(isReceipt(receiptCellOf("88", receiptData(1n), script("99")))).toBe(false);
  });
});

describe("receiptsFrom", () => {
  const header = headerLike({ dao: { c: 0n, ar: 10000000000000000n, s: 0n, u: 0n } });

  it("values only the receipts of a batch, ignoring trailing payload bytes", async () => {
    const receipt = receiptCellOf(
      "11",
      ccc.hexFrom([
        ...encodeReceiptData({
          depositQuantity: 2n,
          depositAmount: ccc.fixedPointFrom(100000),
        }),
        0xab,
        0xcd,
      ]),
    );
    const other = depositCellOf("12");
    const client = new StubClient({
      getHeaderByNumber: async (): Promise<ccc.ClientBlockHeader> => {
        await Promise.resolve();
        return header;
      },
    });

    const receipts = await receiptsFrom(client, [
      { cell: other, blockNumber: 1n },
      { cell: receipt, blockNumber: 1n },
    ]);

    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      ckbValue: ccc.fixedPointFrom(100082),
      udtValue: ccc.fixedPointFrom(200000),
      header,
    });
  });
});

describe("findDeposits", () => {
  const tip = headerLike({ epoch: [170n, 0n, 1n], number: 3n });
  const depositHeader = headerLike({
    epoch: [1n, 0n, 1n],
    number: 1n,
    dao: { c: 0n, ar: 10000000000000000n, s: 0n, u: 0n },
  });

  it("scans the logic lock for DAO deposits and values them at their deposit header", async () => {
    const depositCell = depositCellOf("44");
    const wrongLock = depositCellOf("55", script("77"));
    const queries: cccA.JsonRpcIndexerSearchKey[] = [];
    const client = new StubClient({
      cells: (query): readonly StubCell[] => {
        queries.push(query);
        return [depositCell, wrongLock].map((cell) => ({ cell, blockNumber: 1n }));
      },
      getHeaderByNumber: async (number): Promise<ccc.ClientBlockHeader | undefined> => {
        await Promise.resolve();
        return ccc.numFrom(number) === 1n ? depositHeader : undefined;
      },
    });

    const deposits = await findDeposits(client, tip);

    expect(queries).toEqual([
      {
        script: cccA.JsonRpcTransformers.scriptFrom(ICKB_LOGIC),
        script_type: "lock",
        script_search_mode: "exact",
        filter: {
          script: cccA.JsonRpcTransformers.scriptFrom(DAO),
          output_data: DAO_DEPOSIT_DATA,
          output_data_filter_mode: "exact",
        },
        with_data: true,
      },
    ]);
    expect(deposits).toHaveLength(1);
    expect(deposits[0]).toMatchObject({
      cell: depositCell,
      header: depositHeader,
      udtValue: ickbValue(depositCell.capacityFree, depositHeader),
    });
    expect(deposits[0]?.ckbValue).toBe(
      depositCell.cellOutput.capacity +
        ccc.calcDaoProfit(depositCell.capacityFree, depositHeader, tip),
    );
    expect(deposits[0]?.claimEpoch.eq(ccc.calcDaoClaimEpoch(depositHeader, tip))).toBe(
      true,
    );
  });
});
