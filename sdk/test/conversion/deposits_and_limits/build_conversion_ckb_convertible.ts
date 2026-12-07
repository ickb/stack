import { ccc } from "@ckb-ccc/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildConversionTransaction } from "../../../src/build.ts";
import { projectState } from "../../../src/conversion/projection.ts";
import type { AccountState } from "../../../src/conversion/types.ts";
import { DAO_HEADER_INDEX_LIMIT } from "../../../src/dao.ts";
import type { OrderGroup } from "../../../src/order/cells.ts";
import { makeOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";
import { headerLike, state } from "../../transaction/base/support/sdk_core_support.ts";
import {
  nativeUdtCell,
  plainCapacityCell,
  readyWithdrawalGroup,
  receiptCell,
} from "../withdrawal_quotes/support/sdk_cell_support.ts";
import {
  baseTransactionFixture,
  fundedSigner,
  type BaseTransactionFixture,
} from "./support/sdk_fixture_support.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

// The largest witness a supported wallet signs with: JoyID's, under a thousand bytes.
const JOYID_WITNESS = ccc.hexFrom(new Uint8Array(1000));

interface Held {
  account: Partial<AccountState>;
  orders?: OrderGroup[];
  /** A high fee rate by default, so the fee bound counts beyond its margin. */
  feeRate?: bigint;
}
type Holding = (fixture: BaseTransactionFixture) => Held;

const holdings: Array<[string, Holding]> = [
  ["plain CKB alone", (): Held => ({ account: {} })],
  [
    "iCKB",
    ({ botLock }): Held => ({
      account: {
        nativeUdtCells: [
          nativeUdtCell(ccc.fixedPointFrom(100), {
            lock: botLock,
            capacity: ccc.fixedPointFrom(146),
            byte: "e1",
          }),
        ],
      },
    }),
  ],
  [
    "a receipt",
    ({ botLock, logic }): Held => ({
      account: { receipts: [receiptCell("e2", botLock, logic, headerLike(10n))] },
    }),
  ],
  [
    "a refused order",
    ({ botLock }): Held => ({
      account: {},
      orders: [
        makeOrderGroup({
          ownerLock: botLock,
          txHashByte: "e3",
          udtValue: 0n,
        }).group,
      ],
    }),
  ],
  [
    "a ready withdrawal",
    ({ botLock }): Held => ({
      account: {
        withdrawalGroups: [
          readyWithdrawalGroup({
            ownerLock: botLock,
            depositHeader: headerLike(10n),
            withdrawalHeader: headerLike(12n),
          }),
        ],
      },
    }),
  ],
  [
    "a full batch of ready withdrawals",
    ({ botLock }): Held => ({
      // A few kilobytes short of the bound then cost more than its one-CKB margin.
      feeRate: 100_000_000n,
      account: {
        // iCKB, so the iCKB change the bound sets aside is spent, not slack for the fee.
        nativeUdtCells: [
          nativeUdtCell(ccc.fixedPointFrom(100), {
            lock: botLock,
            capacity: ccc.fixedPointFrom(146),
            byte: "e1",
          }),
        ],
        // As many as one transaction collects, each at its own two headers.
        withdrawalGroups: Array.from({ length: DAO_HEADER_INDEX_LIMIT }, (_, index) =>
          readyWithdrawalGroup({
            ownerLock: botLock,
            depositHeader: headerLike(10n + BigInt(index)),
            withdrawalHeader: headerLike(1000n + BigInt(index)),
            txHash: ccc.hexFrom(ccc.numBeToBytes(index + 1, 32)),
          }),
        ),
      },
    }),
  ],
];

describe("ckbConvertible", () => {
  it.each(holdings)(
    "funds a CKB-to-iCKB conversion of all of it, holding %s",
    async (_, holding) => {
      const fixture = baseTransactionFixture();
      const { botLock } = fixture;
      const { account: held, orders = [], feeRate = 1_000_000n } = holding(fixture);
      const account: AccountState = {
        capacityCells: [plainCapacityCell(ccc.fixedPointFrom(5000), botLock, "e0")],
        nativeUdtCells: [],
        receipts: [],
        withdrawalGroups: [],
        ...held,
      };
      const cells = [...account.capacityCells, ...account.nativeUdtCells];
      const { signer } = fundedSigner(cells, [botLock], account.withdrawalGroups);
      // The largest witness counts in the fee completion prices.
      const prepare = signer.prepareTransaction.bind(signer);
      vi.spyOn(signer, "prepareTransaction").mockImplementation(async (txLike) => {
        const tx = await prepare(txLike);
        tx.witnesses[0] = JOYID_WITNESS;
        return tx;
      });
      const sampled = state({ feeRate });
      const projected = projectState(sampled, account, orders, botLock);

      const result = await buildConversionTransaction(
        signer,
        projected,
        "ckb-to-ickb",
        projected.ckbConvertible,
      );

      expect(projected.ckbConvertible).toBeGreaterThan(0n);
      expect(result).toMatchObject({ ok: true });
    },
    // The full batch builds and completes some 500 inputs.
    30_000,
  );

  it("is never negative", () => {
    const { botLock } = baseTransactionFixture();
    const projected = projectState(
      state(),
      {
        capacityCells: [plainCapacityCell(ccc.fixedPointFrom(100), botLock, "e4")],
        nativeUdtCells: [],
        receipts: [],
        withdrawalGroups: [],
      },
      [],
      botLock,
    );

    expect(projected.ckbConvertible).toBe(0n);
  });
});
