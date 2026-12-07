/**
 * Property layer over a position's amount across two reads of its account: it stays put as
 * a transaction between them collects some of its parts.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { committedTransactionResponse, script, StubClient } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DAO, ICKB_LOGIC, ICKB_UDT, ORDER, OWNED_OWNER } from "../../../src/constants.ts";
import { projectState } from "../../../src/conversion/projection.ts";
import type { AccountState, Position } from "../../../src/conversion/types.ts";
import { wholePositions } from "../../../src/history.ts";
import { encodeReceiptData, type ReceiptCell } from "../../../src/logic.ts";
import { MasterCell, OrderCell, OrderGroup } from "../../../src/order/cells.ts";
import { Info } from "../../../src/order/info.ts";
import { OrderData } from "../../../src/order/order_data.ts";
import { encodeOwnerData, OwnerCell, WithdrawalGroup } from "../../../src/owned_owner.ts";
import { DEPOSIT_USED_CAPACITY } from "../../../src/udt.ts";
import { headerLike, state } from "../../transaction/base/support/sdk_core_support.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 200,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const USER = script("11");
const GENESIS_DAO = { c: 0n, ar: 10n ** 16n, s: 0n, u: 0n };
const EMPTY_ACCOUNT: AccountState = {
  capacityCells: [],
  nativeUdtCells: [],
  receipts: [],
  withdrawalGroups: [],
};

const amountArb = fc.bigInt({ min: 1n, max: 10n ** 15n });

/**
 * A conversion the account placed in one direction, its parts at the account's lock: up to
 * three receipts or withdrawal requests and an optional order. The account state holding
 * those parts is the projection's input, the transaction the node's body.
 */
const conversionArb = fc
  .record({
    isCkb2Udt: fc.boolean(),
    parts: fc.array(
      fc.record({ quantity: fc.bigInt({ min: 1n, max: 3n }), amount: amountArb }),
      { maxLength: 3 },
    ),
    order: fc.option(amountArb, { nil: undefined }),
    created: fc.bigInt({ min: 0n, max: 10n ** 8n }),
    depositBlock: fc.bigInt({ min: 1n, max: 1000n }),
  })
  .filter(({ parts, order }) => parts.length > 0 || order !== undefined);

type Conversion = typeof conversionArb extends fc.Arbitrary<infer T> ? T : never;

interface Held {
  receipts: ReceiptCell[];
  withdrawalGroups: WithdrawalGroup[];
  orders: OrderGroup[];
}

function placed({ isCkb2Udt, parts, order, created, depositBlock }: Conversion): {
  tx: ccc.Transaction;
  held: Held;
} {
  const tx = ccc.Transaction.default();
  const header = headerLike(depositBlock + 1n, { timestamp: created });
  const depositHeader = headerLike(depositBlock, { dao: GENESIS_DAO });
  const add = (output: ccc.CellOutputLike, data: ccc.HexLike): number =>
    tx.addOutput(output, data) - 1;
  const later: Array<(txHash: ccc.Hex) => void> = [];
  const held: Held = { receipts: [], withdrawalGroups: [], orders: [] };
  const cell = (txHash: ccc.Hex, index: number): ccc.Cell => {
    const output = tx.getOutput(index);
    if (output === undefined) {
      throw new Error(`No output ${String(index)}`);
    }
    return ccc.Cell.from({
      outPoint: { txHash, index: BigInt(index) },
      cellOutput: output.cellOutput,
      outputData: output.outputData,
    });
  };
  for (const { quantity, amount } of parts) {
    if (isCkb2Udt) {
      const index = add(
        { capacity: ccc.fixedPointFrom(200), lock: USER, type: ICKB_LOGIC },
        encodeReceiptData({ depositQuantity: quantity, depositAmount: amount }),
      );
      later.push((txHash) => {
        const receipt = cell(txHash, index);
        held.receipts.push({ cell: receipt, header, ckbValue: 0n, udtValue: 0n });
      });
    } else {
      const index = add(
        { capacity: amount + DEPOSIT_USED_CAPACITY, lock: OWNED_OWNER, type: DAO },
        ccc.mol.Uint64LE.encode(depositBlock),
      );
      add(
        { capacity: ccc.fixedPointFrom(61), lock: USER, type: OWNED_OWNER },
        encodeOwnerData({ ownedDistance: -1n }),
      );
      later.push((txHash) => {
        const owned = cell(txHash, index);
        held.withdrawalGroups.push(
          new WithdrawalGroup(
            {
              cell: owned,
              depositHeader,
              requestHeader: header,
              claimEpoch: header.epoch.add([180n, 0n, 1n]),
              // Claimable, so a later transaction may collect it.
              isReady: true,
              ckbValue: owned.cellOutput.capacity,
            },
            new OwnerCell(cell(txHash, index + 1)),
          ),
        );
      });
    }
  }
  if (order !== undefined) {
    const data = OrderData.from({
      udtValue: isCkb2Udt ? 0n : order,
      master: { type: "relative", value: { distance: 1n, padding: new Uint8Array(32) } },
      info: Info.create(isCkb2Udt, { ckbScale: 1n, udtScale: 2n }),
    });
    const mint = ccc.CellOutput.from({ capacity: 0n, lock: ORDER, type: ICKB_UDT });
    mint.capacity =
      ccc.fixedPointFrom(mint.occupiedSize + data.toBytes().length) +
      (isCkb2Udt ? order : 0n);
    const index = add(mint, data.toBytes());
    add({ capacity: ccc.fixedPointFrom(61), lock: USER, type: ORDER }, "0x");
    later.push((txHash) => {
      const origin = OrderCell.mustFrom(cell(txHash, index), 1n);
      held.orders.push(
        new OrderGroup(new MasterCell(cell(txHash, index + 1)), origin, origin, header),
      );
    });
  }
  const txHash = tx.hash();
  for (const resolve of later) {
    resolve(txHash);
  }
  return { tx, held };
}

/** The positions a read shows of the parts still held, whole as `readState` makes them. */
async function read(
  client: ccc.Client,
  { receipts, withdrawalGroups, orders }: Held,
): Promise<Position[]> {
  const tip = headerLike(10n ** 6n, { timestamp: 10n ** 9n });
  const { positions } = projectState(
    state({ tip }),
    { ...EMPTY_ACCOUNT, receipts, withdrawalGroups },
    orders,
    USER,
  );
  return wholePositions(client, [USER], positions);
}

describe("a position across two reads", () => {
  it("keeps a position's amount as its parts are collected", async () => {
    await fc.assert(
      fc.asyncProperty(
        conversionArb,
        fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
        async (conversion, kept) => {
          const { tx, held } = placed(conversion);
          const client = new StubClient({
            getTransaction: async (): ReturnType<ccc.Client["getTransaction"]> => {
              await Promise.resolve();
              return committedTransactionResponse(tx);
            },
            getHeaderByNumber: async (): ReturnType<ccc.Client["getHeaderByNumber"]> => {
              await Promise.resolve();
              return headerLike(conversion.depositBlock, { dao: GENESIS_DAO });
            },
          });
          // A later read, after a transaction collected the parts not kept.
          const keep = <T>(items: T[], offset: number): T[] =>
            items.filter((_, index) => kept[index + offset] ?? true);
          const after = {
            receipts: keep(held.receipts, 0),
            withdrawalGroups: keep(held.withdrawalGroups, 0),
            orders: keep(held.orders, 3),
          };
          const [whole] = await read(client, held);
          const [rest] = await read(client, after);

          expect(typeof whole?.amount).toBe("bigint");
          expect(rest?.amount ?? whole?.amount).toBe(whole?.amount);
        },
      ),
    );
  });
});
