import { ccc } from "@ckb-ccc/core";
import { defined, script } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import {
  MAX_COLLECTED_ORDERS,
  projectState,
} from "../../../src/conversion/projection.ts";
import type { AccountState, Position } from "../../../src/conversion/types.ts";
import { decodeReceiptData, depositedCkb, type ReceiptCell } from "../../../src/logic.ts";
import { OrderCell, OrderGroup } from "../../../src/order/cells.ts";
import { OrderData } from "../../../src/order/order_data.ts";
import { makeOrderGroup } from "../../conversion/planning/support/sdk_order_support.ts";
import {
  receiptValue,
  withdrawalValue,
} from "../../conversion/withdrawal_quotes/support/sdk_cell_support.ts";
import {
  hash,
  headerLike,
  state,
} from "../../transaction/base/support/sdk_core_support.ts";

const TIP = headerLike(9n, { timestamp: 1000n });
const U = 10n ** 10n;

function header(timestamp: bigint): ccc.ClientBlockHeader {
  return headerLike(1n, { timestamp });
}

/** A sell of `udtValue` iCKB: at 2 CKB per iCKB the bot fills it, at 1:2 it is collected. */
function sell(
  byte: string,
  ratio: { ckbScale: bigint; udtScale: bigint },
  created: ccc.ClientBlockHeader,
  udtValue = U,
): OrderGroup {
  return makeOrderGroup({
    ownerLock: script("11"),
    txHashByte: byte,
    ratio,
    isCkb2Udt: false,
    udtValue,
    header: created,
  }).group;
}

/** A buy of `2 * U` CKB, at par by default, that a fill has traded half of for `U` iCKB. */
function halfFilledBuy(
  byte: string,
  created: ccc.ClientBlockHeader,
  ratio?: { ckbScale: bigint; udtScale: bigint },
): OrderGroup {
  const options = { ownerLock: script("11"), txHashByte: byte, header: created, ratio };
  const occupied = ccc.fixedPointFrom(makeOrderGroup(options).orderCell.occupiedSize);
  const { group } = makeOrderGroup({ ...options, orderCapacity: occupied + 2n * U });
  const { cell, data } = group.order;
  const filled = ccc.Cell.from({
    outPoint: cell.outPoint,
    cellOutput: {
      capacity: occupied + U,
      lock: cell.cellOutput.lock,
      type: cell.cellOutput.type,
    },
    outputData: OrderData.from({
      udtValue: U,
      master: data.master,
      info: data.info,
    }).toBytes(),
  });
  return new OrderGroup(
    group.master,
    defined(OrderCell.tryFrom(filled, 1n)),
    group.origin,
    created,
  );
}

function receiptAt(byte: string, created: ccc.ClientBlockHeader): ReceiptCell {
  return { ...receiptValue(1n, 7n, byte), header: created };
}

/** The order as committed at block 1, so a tip past it sees it sitting. */
function committed(group: OrderGroup): OrderGroup {
  return new OrderGroup(
    group.master,
    defined(OrderCell.tryFrom(group.order.cell, 1n)),
    group.origin,
    group.header,
  );
}

function positions(
  account: Partial<AccountState>,
  orders: OrderGroup[] = [],
  tip = TIP,
): Position[] {
  return projectState(
    state({ tip }),
    {
      capacityCells: [],
      nativeUdtCells: [],
      receipts: [],
      withdrawalGroups: [],
      ...account,
    },
    orders,
    script("11"),
  ).positions;
}

describe("projectState positions", () => {
  it("makes one position of a conversion's parts, newest first, collectable as its parts are", () => {
    // One conversion: an order the bot fills and a withdrawal request halfway to its claim.
    const created = header(200n);
    const filling = sell("71", { ckbScale: 2n, udtScale: 1n }, created);
    const halfway = withdrawalValue({
      ckbValue: 1n,
      udtValue: 3n * U,
      isReady: false,
      maturityUnix: 1800n,
      byte: "71",
      requestHeader: created,
    });
    // A later one whose order the bot refuses: collectable now, its withdrawal not yet.
    const later = header(300n);
    const refused = sell("72", { ckbScale: 1n, udtScale: 2n }, later);
    const waiting = withdrawalValue({
      ckbValue: 1n,
      udtValue: U,
      isReady: false,
      maturityUnix: 1700n,
      byte: "72",
      requestHeader: later,
    });
    // An earlier one whose withdrawal can be claimed: all of it collectable.
    const claimable = withdrawalValue({
      ckbValue: 1n,
      udtValue: U,
      isReady: true,
      maturityUnix: 100n,
      byte: "70",
      requestHeader: header(100n),
    });

    // The newest, a receipt, collected last in the account's order but listed first.
    const receipt = receiptAt("73", header(400n));

    expect(
      positions(
        { withdrawalGroups: [halfway, waiting, claimable], receipts: [receipt] },
        [filling, refused],
      ),
    ).toEqual([
      {
        txHash: hash("73"),
        direction: "ckb-to-ickb",
        amount: depositedCkb(decodeReceiptData(receipt.cell.outputData)),
        progress: 1,
        createdAt: new Date(400),
        collectable: "all",
      },
      {
        txHash: hash("72"),
        direction: "ickb-to-ckb",
        amount: 2n * U,
        // The refused order done, collected as it stands; the request halfway to its claim.
        progress: 0.75,
        createdAt: new Date(300),
        collectable: "some",
        readyAt: new Date(1700),
        isLate: false,
      },
      {
        txHash: hash("71"),
        direction: "ickb-to-ckb",
        amount: 4n * U,
        // Weighted by amount: the request's 3U halfway, the unfilled order's U at zero.
        progress: 0.375,
        createdAt: new Date(200),
        collectable: "none",
        // The order's fill estimate, a turn from its request, is later than the claim.
        readyAt: new Date(200 + 600_000),
        isLate: false,
      },
      {
        txHash: hash("70"),
        direction: "ickb-to-ckb",
        amount: U,
        progress: 1,
        createdAt: new Date(100),
        collectable: "all",
      },
    ]);
  });

  it("estimates each part's progress: an order's fill, a request's time, a receipt done", () => {
    const created = header(200n);
    const position = (
      account: Partial<AccountState>,
      orders: OrderGroup[] = [],
    ): Pick<Position, "amount" | "progress"> => {
      const [only, ...rest] = positions(account, orders);
      expect(rest).toEqual([]);
      return { amount: only?.amount ?? -1n, progress: only?.progress ?? -1 };
    };
    const request = (
      maturityUnix: bigint,
      requested = created,
    ): AccountState["withdrawalGroups"] => [
      withdrawalValue({
        ckbValue: 1n,
        udtValue: U,
        isReady: false,
        maturityUnix,
        requestHeader: requested,
      }),
    ];
    const receipt = receiptAt("73", created);

    // A buy the bot fills, at twice par: the U iCKB it got are worth 2U CKB at its own
    // ratio, two thirds of its value. At par the bot refuses it, so the next transaction
    // collects it as it stands: done.
    expect(
      position({}, [halfFilledBuy("74", created, { ckbScale: 1n, udtScale: 2n })]),
    ).toEqual({ amount: 2n * U, progress: 2 / 3 });
    expect(position({}, [halfFilledBuy("74", created)])).toEqual({
      amount: 2n * U,
      progress: 1,
    });
    expect(position({ withdrawalGroups: request(1800n) }).progress).toBe(0.5);
    // Past its claim, or claimable as it was requested, it is done; requested after the
    // read's tip it has not started.
    expect(position({ withdrawalGroups: request(500n) }).progress).toBe(1);
    expect(position({ withdrawalGroups: request(200n) }).progress).toBe(1);
    expect(position({ withdrawalGroups: request(3000n, header(2000n)) }).progress).toBe(
      0,
    );
    expect(position({ receipts: [receipt] })).toEqual({
      amount: depositedCkb(decodeReceiptData(receipt.cell.outputData)),
      progress: 1,
    });
    // An order that took nothing has nothing left to do.
    expect(
      position({}, [sell("75", { ckbScale: 1n, udtScale: 2n }, created, 0n)]),
    ).toEqual({
      amount: 0n,
      progress: 1,
    });
  });

  it("marks an order late once its date has passed and the bot has left it sitting", () => {
    const created = header(200n);
    const filling = committed(sell("71", { ckbScale: 2n, udtScale: 1n }, created));
    // Its sibling request, claimable earlier, is never late: the position is.
    const request = withdrawalValue({
      ckbValue: 1n,
      udtValue: U,
      isReady: false,
      maturityUnix: 1800n,
      byte: "71",
      requestHeader: created,
    });
    // With the bot short of CKB, a turn from its request.
    const due = 200n + 600_000n;
    const at = (number: bigint, timestamp: bigint): Position | undefined =>
      positions(
        { withdrawalGroups: [request] },
        [filling],
        headerLike(number, { timestamp }),
      )[0];

    expect(at(9n, due)).toMatchObject({
      collectable: "none",
      readyAt: new Date(Number(due)),
      isLate: true,
    });
    // Before its date, or not yet sitting, it is due rather than late.
    expect(at(9n, due - 1n)).toMatchObject({ isLate: false });
    expect(at(1n, due)).toMatchObject({ isLate: false });
  });

  it("reads a position with a late order as late only once its own date has passed", () => {
    const created = header(200n);
    const filling = committed(sell("71", { ckbScale: 2n, udtScale: 1n }, created));
    const due = 200n + 600_000n;
    // Its sibling request claims five days after the order fell due.
    const claim = due + 5n * 24n * 60n * 60n * 1000n;
    const request = withdrawalValue({
      ckbValue: 1n,
      udtValue: U,
      isReady: false,
      maturityUnix: claim,
      byte: "71",
      requestHeader: created,
    });
    const at = (timestamp: bigint): Position | undefined =>
      positions(
        { withdrawalGroups: [request] },
        [filling],
        headerLike(9n, { timestamp }),
      )[0];

    expect(at(due)).toMatchObject({ readyAt: new Date(Number(claim)), isLate: false });
    expect(at(claim)).toMatchObject({ readyAt: new Date(Number(claim)), isLate: true });
  });

  it("counts a collectable order past one transaction's share as converting, as the balances do", () => {
    const refused = Array.from({ length: MAX_COLLECTED_ORDERS + 1 }, (_, index) =>
      committed(
        sell(
          index.toString(16).padStart(2, "0"),
          { ckbScale: 1n, udtScale: 2n },
          header(200n),
          U + BigInt(index),
        ),
      ),
    );

    // The smallest waits for the transaction after, not for the bot: dated at its request,
    // not by a fill estimate, and sitting past that date but not late.
    expect(
      positions({}, refused, headerLike(9n, { timestamp: 10n ** 9n })).filter(
        ({ collectable }) => collectable !== "all",
      ),
    ).toMatchObject([
      {
        txHash: hash("00"),
        collectable: "none",
        readyAt: new Date(200),
        isLate: false,
      },
    ]);
  });

  it("keeps apart the two directions of a transaction built outside the SDK", () => {
    const created = header(200n);

    expect(
      positions(
        {
          receipts: [receiptAt("76", created)],
          withdrawalGroups: [
            withdrawalValue({
              ckbValue: 1n,
              udtValue: U,
              isReady: true,
              byte: "76",
              requestHeader: created,
            }),
          ],
        },
        [halfFilledBuy("76", created)],
      ).map(({ txHash, direction }) => ({ txHash, direction })),
    ).toEqual([
      // The buy and the receipt, one CKB-to-iCKB conversion; the request apart.
      { txHash: hash("76"), direction: "ckb-to-ickb" },
      { txHash: hash("76"), direction: "ickb-to-ckb" },
    ]);
  });
});
