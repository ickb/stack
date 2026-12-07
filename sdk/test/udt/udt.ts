import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import {
  byte32FromByte,
  depositToIckb,
  script,
  StubClient,
  headerLike as testHeaderLike,
} from "@ickb/testkit";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DAO, ICKB_LOGIC, ICKB_UDT } from "../../src/constants.ts";
import { DAO_DEPOSIT_DATA } from "../../src/dao.ts";
import { ickb } from "../../src/index.ts";
import { encodeReceiptData } from "../../src/logic.ts";
import {
  addChange,
  ckbFromUdt,
  DEPOSIT_USED_CAPACITY,
  exchangeRatioAt,
  ICKB_DEPOSIT_CAP,
  ickbAccountingRatio,
  ickbValue,
  inputBalance,
  isUdt,
  minimumXudtCellCapacity,
  udtFromCkb,
  worthCurve,
} from "../../src/udt.ts";
import { headerHash } from "../../src/utils/verified_client.ts";
import { WORTH_CURVE_HEADERS } from "./fixtures/worth_curve_headers.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 250,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const type = ICKB_UDT;
const lock = script("22");

function headerLike(ar: bigint): ccc.ClientBlockHeader {
  return testHeaderLike({
    dao: { c: 0n, ar, s: 0n, u: 0n },
    epoch: [1n, 0n, 1n],
    number: 1n,
  });
}

function receiptCell(outputData: ccc.Hex, txHashByte = "11"): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(txHashByte), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(100082), lock, type: ICKB_LOGIC },
    outputData,
  });
}

function receiptOutputData(
  depositQuantity: bigint,
  depositAmount: ccc.FixedPoint,
): ccc.Hex {
  return ccc.hexFrom([
    ...encodeReceiptData({ depositQuantity, depositAmount }),
    0xab,
    0xcd,
  ]);
}

function xudtCell(balance: ccc.Num, cellType = type, txHashByte = "99"): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(txHashByte), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(100), lock, type: cellType },
    outputData: ccc.numLeToBytes(balance, 16),
  });
}

function depositCell(txHashByte = "88", cellLock = ICKB_LOGIC): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: byte32FromByte(txHashByte), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(100082), lock: cellLock, type: DAO },
    outputData: DAO_DEPOSIT_DATA,
  });
}

function transactionWithInputs(...cells: ccc.Cell[]): ccc.Transaction {
  const tx = ccc.Transaction.default();
  for (const cell of cells) {
    tx.addInput(cell);
  }
  return tx;
}

describe("iCKB xUDT script", () => {
  it("builds xUDT owner-mode args from the iCKB logic script hash", () => {
    expect(ICKB_UDT.args).toBe(`${ICKB_LOGIC.hash()}00000080`);
  });

  it("sizes an xUDT cell from the lock's occupied size", () => {
    const shortLock = script("44");
    const longLock = script("44", `0x${"ab".repeat(40)}`);

    // Capacity, the lock, the iCKB type and sixteen bytes of balance.
    expect(minimumXudtCellCapacity(shortLock)).toBe(
      BigInt(8 + shortLock.occupiedSize + ICKB_UDT.occupiedSize + 16) * ccc.One,
    );
    expect(minimumXudtCellCapacity(longLock) - minimumXudtCellCapacity(shortLock)).toBe(
      40n * ccc.One,
    );
  });
});

describe("isUdt", () => {
  it("identifies only xUDT cells with UDT data", () => {
    expect(isUdt(xudtCell(1n))).toBe(true);
    expect(isUdt(xudtCell(1n, script("77")))).toBe(false);
    expect(isUdt({ cellOutput: { lock, type }, outputData: "0x01" })).toBe(false);
  });
});

describe("inputBalance", () => {
  it("values xUDT inputs and ignores unrelated or prefix-matching foreign cells", async () => {
    const foreign = xudtCell(7n, script("77"), "98");
    const plain = ccc.Cell.from({
      outPoint: { txHash: byte32FromByte("97"), index: 0n },
      cellOutput: { capacity: 100n, lock },
      outputData: "0x",
    });

    await expect(
      inputBalance(
        transactionWithInputs(xudtCell(5n), foreign, plain),
        new StubClient(),
        [],
      ),
    ).resolves.toBe(5n);
  });

  it("adds a receipt and subtracts a logic-locked deposit at the state read's values", async () => {
    const receipt = receiptCell(receiptOutputData(3n, ccc.fixedPointFrom(100000)));
    const deposit = depositCell();
    const unspent = depositCell("89");
    // A deposit under another lock is not iCKB, whatever list it is in.
    const foreign = depositCell("87", script("21"));
    const tx = transactionWithInputs(receipt, deposit, foreign);

    await expect(
      inputBalance(tx, new StubClient(), [
        { cell: receipt, udtValue: 11n },
        { cell: deposit, udtValue: 4n },
        { cell: unspent, udtValue: 100n },
        { cell: foreign, udtValue: 100n },
      ]),
    ).resolves.toBe(7n);
  });

  it("refuses a protocol input the state read did not value", async () => {
    const receipt = receiptCell(receiptOutputData(1n, ccc.fixedPointFrom(100000)));

    await expect(
      inputBalance(transactionWithInputs(receipt), new StubClient(), []),
    ).rejects.toThrow(
      `iCKB input ${receipt.outPoint.toHex()} has no value from the state read`,
    );
  });
});

describe("addChange", () => {
  it("sums only iCKB outputs and adds change only for a positive surplus", () => {
    const tx = ccc.Transaction.from({
      outputs: [
        { lock, type },
        { lock, type: script("77") },
        { lock, type },
      ],
      outputsData: [
        ccc.numLeToBytes(5n, 16),
        ccc.numLeToBytes(9n, 16),
        ccc.numLeToBytes(6n, 16),
      ],
    });

    expect(tx.getOutputsUdtBalance(type)).toBe(11n);

    addChange(tx, lock, 0n);
    expect(tx.outputs).toHaveLength(3);
    addChange(tx, lock, 4n);
    expect(tx.outputs).toHaveLength(4);
    expect(tx.getOutputsUdtBalance(type)).toBe(15n);
  });
});

describe("iCKB conversion", () => {
  it("converts from iCKB to CKB using explicit ratios and header ratios", () => {
    const header = headerLike(20000000000000000n);

    expect(udtFromCkb(100n, { ckbScale: 1n, udtScale: 2n })).toBe(50n);
    expect(ckbFromUdt(100n, { ckbScale: 1n, udtScale: 2n })).toBe(200n);
    expect(ickbAccountingRatio(header)).toEqual({
      ckbScale: 10000000000000000n,
      udtScale: 20000000000000000n,
    });
    expect(exchangeRatioAt(header).udtScale).toBeGreaterThan(
      ickbAccountingRatio(header).udtScale,
    );
  });

  it("rejects non-positive exchange ratio scales", () => {
    expect(() => udtFromCkb(1n, { ckbScale: 0n, udtScale: 1n })).toThrow(
      "Exchange ratio scales must be positive",
    );
    expect(() => ckbFromUdt(1n, { ckbScale: 1n, udtScale: 0n })).toThrow(
      "Exchange ratio scales must be positive",
    );
  });

  it("ickbValue equals the oracle deposit_to_ickb across deposits and ARs", () => {
    const shannonsPerCkb = 10n ** 8n;
    // The deposit range reaches far above the 100_000 iCKB soft cap, so both the
    // undiscounted and the above-cap 10% discount branches are exercised.
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1000n * shannonsPerCkb, max: 1_000_000n * shannonsPerCkb }),
        fc.bigInt({ min: 10n ** 16n, max: 2n * 10n ** 16n }),
        (unoccupied, ar) => {
          expect(ickbValue(unoccupied, headerLike(ar))).toBe(
            depositToIckb(unoccupied, ar),
          );
        },
      ),
    );
  });

  it.each([
    { name: "ckb2udt then back", isCkb2Udt: true },
    { name: "udt2ckb then back", isCkb2Udt: false },
  ])("convert round trip ($name) never gains and loses boundedly", ({ isCkb2Udt }) => {
    const scaleArb = fc.bigInt({ min: 1n, max: 1n << 20n });
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 14n }),
        scaleArb,
        scaleArb,
        (amount, ckbScale, udtScale) => {
          const ratio = { ckbScale, udtScale };
          const across = (isCkb2Udt ? udtFromCkb : ckbFromUdt)(amount, ratio);
          const back = (isCkb2Udt ? ckbFromUdt : udtFromCkb)(across, ratio);
          // Forward floors amount*n/m, the return trip floors again, so the total
          // loss is ceil(r/n) for a remainder r < m: at most ceil((m - 1)/n).
          const [n, m] = isCkb2Udt ? [ckbScale, udtScale] : [udtScale, ckbScale];
          const maxLoss = (m - 1n + n - 1n) / n;
          expect(back).toBeLessThanOrEqual(amount);
          expect(amount - back).toBeLessThanOrEqual(maxLoss);
        },
      ),
    );
  });
});

describe("worthCurve", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs from one to one at genesis to now in 36 points", () => {
    const now = new Date("2026-06-07T18:43:08.091Z");
    vi.useFakeTimers({ now });
    const points = worthCurve("mainnet");

    expect(points).toHaveLength(36);
    expect(points[0]).toEqual({
      time: new Date("2019-11-15T21:09:50.812Z"),
      ckbPerIckb: 1,
    });
    expect(points.at(-1)?.time).toEqual(now);
    // Mainnet's accumulated rate at that time, from its header: 1.19704741.
    expect(Math.abs((points.at(-1)?.ckbPerIckb ?? 0) - 1.19704741)).toBeLessThan(0.0005);
  });

  it("starts each chain at its own genesis", () => {
    vi.useFakeTimers({ now: new Date("2026-11-14T18:20:00Z") });
    const testnet = worthCurve("testnet");

    expect(testnet[0].time).toEqual(new Date("2020-05-12T09:37:10Z"));
    // Testnet's live rate that day was 1.19550 CKB per iCKB, net of the occupied capacity.
    expect(Math.abs((testnet.at(-1)?.ckbPerIckb ?? 0) - 1.1955)).toBeLessThan(0.001);
    expect(worthCurve("mainnet").at(-1)?.ckbPerIckb).toBeGreaterThan(
      testnet.at(-1)?.ckbPerIckb ?? Infinity,
    );
  });
});

// worthCurve's doc (sdk/src/udt.ts) states the bounds and what is compared: "Checked
// against headers across each chain's history in November 2026: within 0.04% on mainnet,
// 0.11% on testnet." and "The standard deposit's occupied capacity is left out, so genesis
// reads one to one."
const WORTH_CURVE_ACCURACY = { mainnet: 0.0004, testnet: 0.0011 } as const;

describe.each(["mainnet", "testnet"] as const)(
  "worthCurve against %s headers",
  (chain) => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // The recorded blocks: mainnet 5,000,000, 10,000,000, 15,000,000 and 21,000,000; testnet
    // 5,000,000, 10,000,000, 16,000,000 and 23,000,000 (fixtures/README.md).
    it.each(WORTH_CURVE_HEADERS[chain].map((raw) => [Number(raw.number), raw] as const))(
      "is within the documented accuracy at block %i",
      (_, raw) => {
        const header = cccA.JsonRpcTransformers.blockHeaderTo(raw);
        // The fixture is the header the chain hashed, not one edited by hand.
        expect(headerHash(header)).toBe(header.hash);
        // The curve's last point is now, so now is the header's time.
        vi.useFakeTimers({ now: Number(header.timestamp) });
        const point = ickb.worthCurve(chain).at(-1);
        // One deposit cap's worth at the header's ratio, less the occupied capacity the
        // ratio spreads over it: the DAO accumulated rate the curve models.
        const real =
          Number(
            ckbFromUdt(ICKB_DEPOSIT_CAP, ickb.exchangeRatioAt(header)) -
              DEPOSIT_USED_CAPACITY,
          ) / Number(ICKB_DEPOSIT_CAP);

        expect(point?.time.getTime()).toBe(Number(header.timestamp));
        expect(Math.abs((point?.ckbPerIckb ?? 0) / real - 1)).toBeLessThanOrEqual(
          WORTH_CURVE_ACCURACY[chain],
        );
      },
    );
  },
);
