/**
 * Property layer over a pending order's date across two reads of its account: it stays put
 * at any later tip until the order itself changes.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import { script } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { projectState } from "../../../src/conversion/projection.ts";
import type { AccountState } from "../../../src/conversion/types.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { makeOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";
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
const EMPTY_ACCOUNT: AccountState = {
  capacityCells: [],
  nativeUdtCells: [],
  receipts: [],
  withdrawalGroups: [],
};

// Prices the bot fills and refuses in either direction: a refused order dates at its request.
const RATIOS = [
  { ckbScale: 1n, udtScale: 1n },
  { ckbScale: 1n, udtScale: 2n },
  { ckbScale: 2n, udtScale: 1n },
];

const WHEN = fc.bigInt({ min: 0n, max: 10n ** 8n });

const orderArb = fc.record({
  isCkb2Udt: fc.boolean(),
  ratio: fc.constantFrom(...RATIOS),
  amount: fc.bigInt({ min: 1n, max: 10n ** 15n }),
  created: WHEN,
});

/** The order drawn, minted in the transaction `byte` names. */
function orderOf(
  {
    isCkb2Udt,
    ratio,
    amount,
    created,
  }: typeof orderArb extends fc.Arbitrary<infer T> ? T : never,
  byte: string,
): OrderGroup {
  const base = { ownerLock: USER, txHashByte: byte, ratio, isCkb2Udt };
  const occupied = ccc.fixedPointFrom(makeOrderGroup(base).orderCell.occupiedSize);
  return makeOrderGroup({
    ...base,
    orderCapacity: occupied + (isCkb2Udt ? amount : 0n),
    udtValue: isCkb2Udt ? 0n : amount,
    header: headerLike(1n, { timestamp: created }),
  }).group;
}

const byteOf = (index: number): string => (index + 16).toString(16);

/** The date of the account's one position, as `projectState` shows it at `tip`. */
function readyAt(
  order: OrderGroup,
  tip: ccc.ClientBlockHeader,
  orderBook: OrderGroup[],
): Date | undefined {
  const [position] = projectState(
    state({ tip, orderBook }),
    EMPTY_ACCOUNT,
    [order],
    USER,
  ).positions;
  return position !== undefined && "readyAt" in position ? position.readyAt : undefined;
}

describe("an order across two reads", () => {
  it("dates a pending order the same at any later tip, whoever buys meanwhile", () => {
    fc.assert(
      fc.property(
        orderArb,
        fc.array(orderArb, { maxLength: 4 }),
        fc.array(orderArb, { maxLength: 4 }),
        fc.tuple(WHEN, WHEN, fc.bigInt({ min: 0n, max: 10n ** 4n })),
        (drawn, others, joining, [first, later, blocks]) => {
          const order = orderOf(drawn, "01");
          const book = [
            order,
            ...others.map((other, index) => orderOf(other, byteOf(index))),
          ];
          // Only buyers join: a seller priced ahead of a sell is a real change to it.
          const joiners = joining
            .map((other, index) => orderOf(other, byteOf(index + 8)))
            .filter((group) => group.order.data.info.isCkb2Udt());
          const tip = headerLike(2n, { timestamp: order.header.timestamp + first });
          const next = headerLike(2n + blocks, { timestamp: tip.timestamp + later });

          expect(readyAt(order, next, [...book, ...joiners])).toEqual(
            readyAt(order, tip, book),
          );
        },
      ),
    );
  });
});
