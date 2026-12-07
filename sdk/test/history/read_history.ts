import { ccc } from "@ckb-ccc/core";
import type { cccA } from "@ckb-ccc/core/advanced";
import {
  committedTransactionResponse,
  script,
  StubClient,
  type StubTransactionRecord,
} from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { DAO, ICKB_LOGIC, ORDER, OWNED_OWNER } from "../../src/constants.ts";
import type { Position } from "../../src/conversion/types.ts";
import { readHistory, wholePositions, type HistoryEntry } from "../../src/history.ts";
import { encodeReceiptData } from "../../src/logic.ts";
import { Info } from "../../src/order/info.ts";
import { Ratio } from "../../src/order/ratio.ts";
import { Relative } from "../../src/order/relative.ts";
import { OwnerDataCodec } from "../../src/owned_owner.ts";
import { DEPOSIT_USED_CAPACITY, ICKB_DEPOSIT_CAP } from "../../src/udt.ts";
import {
  directionalInfo,
  dualInfo,
  makeOrderCell,
} from "../order/matching/support/order_order_helpers.ts";
import { hash, headerLike } from "../transaction/base/support/sdk_core_support.ts";

const USER = script("11");
const SECOND = script("12");
const FOREIGN = script("99");
// At genesis's accumulated rate a CKB of free deposit capacity is worth an iCKB.
const GENESIS_DAO = { c: 0n, ar: 10n ** 16n, s: 0n, u: 0n };
const DEPOSIT_AMOUNT = ccc.fixedPointFrom(1000);
// What the order offers: the CKB of a CKB-to-iCKB one, the iCKB of an iCKB-to-CKB one.
const ORDER_CKB = ccc.fixedPointFrom(300);
const ORDER_ICKB = ccc.fixedPointFrom(7);

/**
 * A conversion's outputs: what `lock` placed, beside cells no account lock owns. By default
 * a CKB-to-iCKB one, a receipt for two deposits and an order for the rest; `requests` are
 * the free capacities of withdrawal requests of deposits from block 3.
 */
function conversion(
  lock: ccc.Script,
  nonce: string,
  parts: {
    receipt?: boolean;
    requests?: readonly ccc.FixedPoint[];
    order?: "ckb-to-ickb" | "ickb-to-ckb" | "dual" | false;
  } = {},
): ccc.Transaction {
  const tx = ccc.Transaction.from({
    // An input of its own keeps each body, and so each hash, apart.
    inputs: [{ previousOutput: { txHash: hash(nonce), index: 0n } }],
  });
  const add = (cellOutput: ccc.CellOutputLike, outputData: ccc.HexLike = "0x"): void => {
    tx.addOutput(cellOutput, outputData);
  };
  add(
    { capacity: ccc.fixedPointFrom(1082), lock: ICKB_LOGIC, type: DAO },
    "0x0000000000000000",
  );
  if (parts.receipt ?? true) {
    add(
      { capacity: ccc.fixedPointFrom(200), lock, type: ICKB_LOGIC },
      encodeReceiptData({ depositQuantity: 2n, depositAmount: DEPOSIT_AMOUNT }),
    );
  }
  for (const free of parts.requests ?? []) {
    add(
      { capacity: free + DEPOSIT_USED_CAPACITY, lock: OWNED_OWNER, type: DAO },
      "0x0300000000000000",
    );
    add(
      { capacity: ccc.fixedPointFrom(100), lock, type: OWNED_OWNER },
      OwnerDataCodec.encode({ ownedDistance: -1n }),
    );
  }
  const order = parts.order ?? "ckb-to-ickb";
  if (order !== false) {
    const mint = makeOrderCell({
      ckbUnoccupied: ORDER_CKB,
      udtValue: ORDER_ICKB,
      info: {
        "ckb-to-ickb": directionalInfo(),
        "ickb-to-ckb": Info.create(false, Ratio.from({ ckbScale: 1n, udtScale: 1n })),
        dual: dualInfo(),
      }[order],
      master: { type: "relative", value: Relative.create(1n) },
      outPoint: { txHash: hash("00"), index: 0n },
    });
    add(mint.cell.cellOutput, mint.cell.outputData);
    add({ capacity: ccc.fixedPointFrom(74), lock, type: ORDER });
  }
  // A receipt at a lock the account doesn't hold: never counted.
  add(
    { capacity: ccc.fixedPointFrom(200), lock: FOREIGN, type: ICKB_LOGIC },
    encodeReceiptData({ depositQuantity: 1n, depositAmount: 1n }),
  );
  return tx;
}

/** The record the index gives for `tx` at `blockNumber`, its matched cells outputs unless said. */
function record(
  tx: ccc.Transaction,
  blockNumber: bigint,
  txIndex: bigint,
  isInput = false,
  cells = [{ isInput, cellIndex: 0n }],
): StubTransactionRecord {
  return { txHash: tx.hash(), blockNumber, txIndex, cells };
}

/** A two-address signer over a node serving these index records, bodies and headers. */
function history(
  records: Map<ccc.Script, StubTransactionRecord[]>,
  bodies: ccc.Transaction[],
  cache?: ccc.ClientCache,
): {
  signer: ccc.Signer;
  pages: Array<{ key: cccA.JsonRpcIndexerSearchKey; order: string }>;
  bodyReads: ccc.Hex[];
  headerReads: ccc.Num[];
} {
  const pages: Array<{ key: cccA.JsonRpcIndexerSearchKey; order: string }> = [];
  const bodyReads: ccc.Hex[] = [];
  const headerReads: ccc.Num[] = [];
  const client = new StubClient({
    ...(cache === undefined ? {} : { cache }),
    transactions: (key, order): readonly StubTransactionRecord[] => {
      const lock = ccc.Script.from({
        codeHash: key.script.code_hash,
        hashType: key.script.hash_type,
        args: key.script.args,
      });
      pages.push({ key, order });
      return [...records].find(([candidate]) => candidate.eq(lock))?.[1] ?? [];
    },
    getTransaction: async (txHash): ReturnType<ccc.Client["getTransaction"]> => {
      bodyReads.push(ccc.hexFrom(txHash));
      await Promise.resolve();
      const body = bodies.find((tx) => tx.hash() === ccc.hexFrom(txHash));
      return body === undefined ? undefined : committedTransactionResponse(body);
    },
    getHeaderByNumber: async (number): ReturnType<ccc.Client["getHeaderByNumber"]> => {
      headerReads.push(ccc.numFrom(number));
      await Promise.resolve();
      return headerLike(ccc.numFrom(number), {
        timestamp: 1000n * ccc.numFrom(number),
        dao: GENESIS_DAO,
      });
    },
  });
  return {
    signer: new ccc.SignerCkbScriptReadonly(client, [USER, SECOND]),
    pages,
    bodyReads,
    headerReads,
  };
}

async function all(signer: ccc.Signer): Promise<HistoryEntry[]> {
  const entries: HistoryEntry[] = [];
  for await (const entry of readHistory(signer)) {
    entries.push(entry);
  }
  return entries;
}

describe("readHistory", () => {
  it("sums a CKB-to-iCKB conversion: each deposit's whole capacity and the order's CKB", async () => {
    const tx = conversion(USER, "a1");
    const { signer } = history(new Map([[USER, [record(tx, 5n, 0n)]]]), [tx]);

    await expect(all(signer)).resolves.toEqual([
      {
        txHash: tx.hash(),
        createdAt: new Date(5000),
        direction: "ckb-to-ickb",
        // Two deposits of 1,000 CKB free and 82 occupied, then the order's 300.
        amount: ccc.fixedPointFrom(2 * 1082 + 300),
      },
    ]);
  });

  it("sums an iCKB-to-CKB conversion: each request at its deposit's iCKB, the order's iCKB", async () => {
    // At genesis's rate a CKB of free capacity is worth an iCKB, short of the cap's 10%
    // discount: 10 shannons past the cap are worth 9.
    const tx = conversion(USER, "a7", {
      receipt: false,
      requests: [ICKB_DEPOSIT_CAP + 10n, DEPOSIT_AMOUNT],
      order: "ickb-to-ckb",
    });
    const { signer, headerReads } = history(new Map([[USER, [record(tx, 5n, 0n)]]]), [
      tx,
    ]);

    await expect(all(signer)).resolves.toEqual([
      {
        txHash: tx.hash(),
        createdAt: new Date(5000),
        direction: "ickb-to-ckb",
        amount: ICKB_DEPOSIT_CAP + 9n + DEPOSIT_AMOUNT + ORDER_ICKB,
      },
    ]);
    // The transaction's block, then the one deposit block both requests name, once.
    expect(headerReads).toEqual([5n, 3n]);
  });

  it("skips a transaction with parts of both directions, a dual-ratio order too", async () => {
    const mixed = conversion(USER, "a8", { order: "ickb-to-ckb" });
    const dual = conversion(USER, "a9", { receipt: false, order: "dual" });
    const { signer } = history(
      new Map([[USER, [record(mixed, 6n, 0n), record(dual, 5n, 0n)]]]),
      [mixed, dual],
    );

    await expect(all(signer)).resolves.toEqual([]);
  });

  it("merges the addresses newest first, a block's transactions by their index", async () => {
    const newest = conversion(USER, "b1");
    const later = conversion(SECOND, "b2");
    const earlier = conversion(USER, "b3");
    const { signer } = history(
      new Map([
        [USER, [record(newest, 7n, 0n), record(earlier, 5n, 2n)]],
        [SECOND, [record(later, 5n, 3n)]],
      ]),
      [newest, later, earlier],
    );

    const entries = await all(signer);

    expect(entries.map(({ txHash }) => txHash)).toEqual(
      [newest, later, earlier].map((tx) => tx.hash()),
    );
  });

  it("asks the index for each lock's order-master transactions, newest first", async () => {
    const { signer, pages } = history(new Map(), []);

    await all(signer);

    expect(pages).toEqual(
      [USER, SECOND].map((lock) => ({
        key: {
          script: { code_hash: lock.codeHash, hash_type: lock.hashType, args: lock.args },
          script_type: "lock",
          script_search_mode: "exact",
          filter: {
            script: {
              code_hash: ORDER.codeHash,
              hash_type: ORDER.hashType,
              args: ORDER.args,
            },
          },
          group_by_transaction: true,
        },
        order: "desc",
      })),
    );
  });

  it("orders a newer block first whichever address leads", async () => {
    const newest = conversion(SECOND, "b4");
    const later = conversion(USER, "b5");
    const earlier = conversion(SECOND, "b6");
    const { signer } = history(
      new Map([
        [USER, [record(later, 5n, 3n)]],
        [SECOND, [record(newest, 7n, 0n), record(earlier, 5n, 2n)]],
      ]),
      [newest, later, earlier],
    );

    const entries = await all(signer);

    expect(entries.map(({ txHash }) => txHash)).toEqual(
      [newest, later, earlier].map((tx) => tx.hash()),
    );
  });

  it("reads a transaction that spent a master and made one", async () => {
    const update = conversion(USER, "c2");
    const { signer } = history(
      new Map([
        [
          USER,
          [
            record(update, 5n, 0n, false, [
              { isInput: true, cellIndex: 0n },
              { isInput: false, cellIndex: 0n },
            ]),
          ],
        ],
      ]),
      [update],
    );

    await expect(all(signer)).resolves.toHaveLength(1);
  });

  it("keeps a transaction two addresses share once, with what it made for each", async () => {
    // One transaction placing an order at the first address and a deposit at the second.
    const shared = conversion(USER, "c1", { receipt: false });
    shared.addOutput(
      { capacity: ccc.fixedPointFrom(200), lock: SECOND, type: ICKB_LOGIC },
      encodeReceiptData({ depositQuantity: 1n, depositAmount: DEPOSIT_AMOUNT }),
    );
    const { signer } = history(
      new Map([
        [USER, [record(shared, 5n, 0n)]],
        [SECOND, [record(shared, 5n, 0n)]],
      ]),
      [shared],
    );

    const entries = await all(signer);

    expect(entries.map(({ amount }) => amount)).toEqual([
      ORDER_CKB + ccc.fixedPointFrom(1082),
    ]);
  });

  it("keeps a conversion whose first-listed lock only spent a master", async () => {
    // The first lock's master is melted, an input; the new one goes to the second, an output.
    const tx = conversion(SECOND, "c9", { receipt: false });
    const { signer } = history(
      new Map([
        [USER, [record(tx, 5n, 0n, true)]],
        [SECOND, [record(tx, 5n, 0n)]],
      ]),
      [tx],
    );

    const entries = await all(signer);

    expect(entries.map(({ txHash }) => txHash)).toEqual([tx.hash()]);
  });

  it("skips, reading nothing, a transaction that only spent the account's masters", async () => {
    const melt = conversion(USER, "d1");
    const { signer, bodyReads, headerReads } = history(
      new Map([[USER, [record(melt, 5n, 0n, true)]]]),
      [melt],
    );

    await expect(all(signer)).resolves.toEqual([]);
    expect(bodyReads).toEqual([]);
    expect(headerReads).toEqual([]);
  });

  it("skips a transaction that made nothing to report at the account", async () => {
    // The index matched an output, but nothing at the account's locks is a conversion.
    const nothing = conversion(USER, "e1", { receipt: false, order: false });
    const { signer } = history(new Map([[USER, [record(nothing, 5n, 0n)]]]), [nothing]);

    await expect(all(signer)).resolves.toEqual([]);
  });

  it("counts no withdrawal or order a marker or master doesn't lead to", async () => {
    // A body the node claims, its hash checked but never the chain's: beside a conversion,
    // plain change, an owner marker naming a plain cell, another naming no output, a master
    // beside no mint.
    const odd = conversion(USER, "e2");
    odd.addOutput({ capacity: ccc.fixedPointFrom(100), lock: USER });
    odd.addOutput({ capacity: ccc.fixedPointFrom(100), lock: FOREIGN });
    odd.addOutput(
      { capacity: ccc.fixedPointFrom(100), lock: USER, type: OWNED_OWNER },
      OwnerDataCodec.encode({ ownedDistance: -1n }),
    );
    odd.addOutput(
      { capacity: ccc.fixedPointFrom(100), lock: USER, type: OWNED_OWNER },
      OwnerDataCodec.encode({ ownedDistance: 9n }),
    );
    odd.addOutput({ capacity: ccc.fixedPointFrom(74), lock: USER, type: ORDER });
    const { signer } = history(new Map([[USER, [record(odd, 5n, 0n)]]]), [odd]);

    const entries = await all(signer);

    expect(entries.map(({ amount }) => amount)).toEqual([
      ccc.fixedPointFrom(2 * 1082 + 300),
    ]);
  });

  it("counts no order for a mint naming an untyped cell at the account", async () => {
    // The index pairs a plain cell with an order-locked mint naming it, in one body.
    const phantom = conversion(USER, "e3", { receipt: false, order: false });
    const mint = makeOrderCell({
      ckbUnoccupied: ORDER_CKB,
      udtValue: 0n,
      info: directionalInfo(),
      master: { type: "relative", value: Relative.create(1n) },
      outPoint: { txHash: hash("00"), index: 0n },
    });
    phantom.addOutput(mint.cell.cellOutput, mint.cell.outputData);
    phantom.addOutput({ capacity: ccc.fixedPointFrom(74), lock: USER });
    const { signer } = history(new Map([[USER, [record(phantom, 5n, 0n)]]]), [phantom]);

    await expect(all(signer)).resolves.toEqual([]);
  });

  it("stops reading when the caller stops: one page per address for the first entry", async () => {
    const bodies = Array.from({ length: 11 }, (_, index) =>
      conversion(USER, (0xf0 + index).toString(16)),
    );
    const { signer, pages } = history(
      new Map([
        [USER, bodies.map((tx, index) => record(tx, BigInt(100 - index), 0n))],
        [SECOND, bodies.map((tx, index) => record(tx, BigInt(50 - index), 0n))],
      ]),
      bodies,
    );

    for await (const entry of readHistory(signer)) {
      expect(entry.txHash).toBe(bodies[0]?.hash());
      break;
    }

    // CCC asks for ten records a page, so a second page would mean eleven were read.
    expect(pages).toHaveLength(2);
  });

  it("reads one header for two conversions in one block", async () => {
    const first = conversion(USER, "a2");
    const second = conversion(USER, "a3");
    const { signer, headerReads } = history(
      new Map([[USER, [record(first, 5n, 1n), record(second, 5n, 0n)]]]),
      [first, second],
    );

    await expect(all(signer)).resolves.toHaveLength(2);
    expect(headerReads).toEqual([5n]);
  });

  it("refuses a cached body filed under a hash it does not have", async () => {
    // A consumer's cache that files bodies under the hash asked for, unlike CCC's own.
    const named = conversion(USER, "a5");
    const forged = conversion(USER, "a6");
    class MisfilingCache extends ccc.ClientCacheMemory {
      public override async getTransactionResponse(): Promise<ccc.ClientTransactionResponse> {
        await Promise.resolve();
        return committedTransactionResponse(forged);
      }
    }
    const { signer } = history(
      new Map([[USER, [record(named, 5n, 0n)]]]),
      [named],
      new MisfilingCache(),
    );

    await expect(all(signer)).rejects.toThrow(
      `Transaction ${named.hash()} was answered with a body of another hash`,
    );
  });

  it("refuses an indexed transaction the node cannot serve", async () => {
    const lost = conversion(USER, "a4");
    const { signer } = history(new Map([[USER, [record(lost, 5n, 0n)]]]), []);

    await expect(all(signer)).rejects.toThrow(
      `Transaction ${lost.hash()} is indexed but not found`,
    );
  });
});

describe("wholePositions", () => {
  it("keeps a conversion's amount and progress once its receipt is collected", async () => {
    const tx = conversion(USER, "aa");
    const { signer } = history(new Map(), [tx]);
    const receipt = ccc.fixedPointFrom(2 * 1082);
    const position = (amount: bigint, progress: number): Position => ({
      txHash: tx.hash(),
      direction: "ckb-to-ickb",
      amount,
      progress,
      createdAt: new Date(5000),
      collectable: "all",
    });
    // Before: the receipt held, done, beside the order a quarter filled.
    const before = position(receipt + ORDER_CKB, 0.9);
    // After the next transaction collected the receipt: only the order is held.
    const after = position(ORDER_CKB, 0.25);

    const [whole, collected] = await wholePositions(
      signer.client,
      [USER, SECOND],
      [before, after],
    );

    expect(whole).toBe(before);
    expect(collected).toEqual({
      ...after,
      amount: receipt + ORDER_CKB,
      progress:
        (0.25 * Number(ORDER_CKB) + Number(receipt)) / Number(receipt + ORDER_CKB),
    });
  });

  it("sums only the position's direction and the account's outputs", async () => {
    // A receipt and an iCKB-to-CKB order with a request: its two positions share a hash.
    const tx = conversion(USER, "ab", {
      requests: [DEPOSIT_AMOUNT],
      order: "ickb-to-ckb",
    });
    const { signer } = history(new Map(), [tx]);
    const sell: Position = {
      txHash: tx.hash(),
      direction: "ickb-to-ckb",
      amount: ORDER_ICKB,
      progress: 0,
      createdAt: new Date(5000),
      collectable: "none",
      readyAt: new Date(9000),
      isLate: false,
    };

    await expect(wholePositions(signer.client, [USER], [sell])).resolves.toEqual([
      // The request was collected; the foreign receipt and the account's are not its own.
      {
        ...sell,
        amount: DEPOSIT_AMOUNT + ORDER_ICKB,
        progress: Number(DEPOSIT_AMOUNT) / Number(DEPOSIT_AMOUNT + ORDER_ICKB),
      },
    ]);
  });
});
