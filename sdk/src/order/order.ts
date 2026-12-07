import { ccc } from "@ckb-ccc/core";
import { ICKB_UDT, ORDER } from "../constants.ts";
import { findCells, headerByNumber, type ValueComponents } from "../utils/utils.ts";
import { cacheFirstTransaction } from "../utils/verified_client.ts";
import { OrderCell, OrderGroup } from "./cells.ts";
import { Info, type InfoLike } from "./info.ts";
import type { Match } from "./matcher.ts";
import { OrderData } from "./order_data.ts";
import { Relative } from "./relative.ts";

/** Whether the cell is an iCKB order: locked by the order script, typed by iCKB. */
export function isOrder(cell: ccc.Cell): boolean {
  return cell.cellOutput.lock.eq(ORDER) && Boolean(cell.cellOutput.type?.eq(ICKB_UDT));
}

/**
 * Adds a new order cell and its master cell to a partial transaction.
 *
 * @remarks
 * The order output is locked by the order script and typed by the iCKB
 * xUDT. The following master output is typed by the order script and locked by
 * the caller-provided lock.
 */
export function mint(
  txLike: ccc.TransactionLike,
  lock: ccc.Script,
  infoLike: InfoLike,
  { ckbValue, udtValue }: ValueComponents,
): ccc.Transaction {
  const tx = ccc.Transaction.from(txLike);
  const data = OrderData.from({
    udtValue,
    master: { type: "relative", value: Relative.create(1n) },
    info: Info.from(infoLike),
  });
  data.validate();
  if (ckbValue < 0n) {
    throw new Error("ckbValue invalid, negative");
  }

  const outputCount = tx.addOutput({ lock: ORDER, type: ICKB_UDT }, data.toBytes());
  const orderOutput = tx.outputs[outputCount - 1];
  if (orderOutput === undefined) {
    throw new Error("Failed to append order output");
  }
  orderOutput.capacity += ckbValue;
  tx.addOutput({ lock, type: ORDER });
  return tx;
}

/**
 * Adds inputs and partial outputs for a chosen match.
 */
export function addMatch(txLike: ccc.TransactionLike, match: Match): ccc.Transaction {
  const tx = ccc.Transaction.from(txLike);
  const partials = match.partials.map((partial) => validatedPartial(partial));
  let ckbDelta = 0n;
  let udtDelta = 0n;
  for (const { group, ckbOut, udtOut } of partials) {
    ckbDelta += group.order.ckbValue - ckbOut;
    udtDelta += group.order.udtValue - udtOut;
  }
  if (match.ckbDelta !== ckbDelta || match.udtDelta !== udtDelta) {
    throw new Error("Match deltas do not match partial order accounting");
  }
  for (const { group, ckbOut, udtOut } of partials) {
    const { order } = group;
    tx.addInput(order.cell);
    tx.addOutput(
      { lock: ORDER, type: ICKB_UDT, capacity: ckbOut },
      OrderData.from({
        udtValue: udtOut,
        // Stryker disable next-line StringLiteral: the encoder treats every type but "relative" as absolute, so the literal only satisfies the type checker.
        master: { type: "absolute", value: order.getMaster() },
        info: order.data.info,
      }).toBytes(),
    );
  }
  return tx;
}

/**
 * Adds order groups and their master cells as melt inputs.
 *
 * @remarks Melts exactly the groups it is given: callers pass fulfilled groups
 * to collect and a live group to cancel it.
 */
export function melt(txLike: ccc.TransactionLike, groups: OrderGroup[]): ccc.Transaction {
  const tx = ccc.Transaction.from(txLike);
  for (const group of groups) {
    if (!isOrder(group.order.cell)) {
      throw new Error(
        `Melt order ${group.order.cell.outPoint.toHex()} is not an iCKB order`,
      );
    }
  }
  for (const group of groups) {
    tx.addInput(group.order.cell);
    tx.addInput(group.master);
  }
  return tx;
}

/**
 * Finds valid order groups by scanning order cells and master cells. Unresolved or
 * invalid groups are skipped.
 */
export async function findOrders(client: ccc.Client): Promise<OrderGroup[]> {
  const [orders, masters] = await Promise.all([
    findSimpleOrders(client),
    findAllMasters(client),
  ]);
  const rawGroups = new Map(
    masters.map(({ master, blockNumber }) => [
      master.outPoint.toHex(),
      { master, blockNumber, orders: new Array<OrderCell>() },
    ]),
  );
  for (const order of orders) {
    rawGroups.get(order.getMaster().toHex())?.orders.push(order);
  }

  // Each group's origin is one transaction read and its mint header one header read;
  // resolving them together turns a book of fifty orders from seconds of round trips into
  // one, and the verified client shares a header among the groups minted in one block.
  const groups = await Promise.all(
    [...rawGroups.values()]
      .filter((rawGroup) => rawGroup.orders.length > 0)
      .map(async ({ master, blockNumber, orders: candidates }) =>
        resolveOrderGroup(client, master, blockNumber, candidates),
      ),
  );
  return groups.filter((group) => group !== undefined);
}

async function findSimpleOrders(client: ccc.Client): Promise<OrderCell[]> {
  const cells = await findCells(client, {
    script: ORDER,
    scriptType: "lock",
    filter: { script: ICKB_UDT },
    scriptSearchMode: "exact",
    withData: true,
  });
  return cells.flatMap(({ cell, blockNumber }) => {
    const order = OrderCell.tryFrom(cell, blockNumber);
    return order !== undefined && isOrder(cell) ? [order] : [];
  });
}

/**
 * Every master with the block that committed it, which is its mint order's block too:
 * a master is created beside its mint order and never changes until melted.
 */
async function findAllMasters(
  client: ccc.Client,
): Promise<Array<{ master: ccc.Cell; blockNumber: ccc.Num }>> {
  const cells = await findCells(client, {
    script: ORDER,
    scriptType: "type",
    scriptSearchMode: "exact",
    withData: true,
  });
  return cells.map(({ cell, blockNumber }) => ({ master: cell, blockNumber }));
}

/** Resolves one master and its descendant orders into a validated order group. */
async function resolveOrderGroup(
  client: ccc.Client,
  master: ccc.Cell,
  blockNumber: ccc.Num,
  orders: OrderCell[],
): Promise<OrderGroup | undefined> {
  const [origin, header] = await Promise.all([
    findOrigin(client, master.outPoint, blockNumber),
    headerByNumber(client, blockNumber),
  ]);
  // A dual-ratio order, valid on chain but placed by nothing in the stack, is left to
  // whoever placed it: neither matched, estimated, shown nor melted here. A descendant
  // shares its origin's info, so the origin decides.
  if (origin === undefined || origin.data.info.isDualRatio()) {
    return undefined;
  }
  const order = origin.resolve(orders);
  if (order === undefined) {
    return undefined;
  }
  return OrderGroup.tryFrom(master, order, origin, header);
}

/**
 * The mint order created beside the master, read from the master's transaction through
 * the verified client, cache first.
 */
async function findOrigin(
  client: ccc.Client,
  master: ccc.OutPoint,
  blockNumber: ccc.Num,
): Promise<OrderCell | undefined> {
  // The body is checked against its hash, cached or not; the order in it is still a node's
  // claim until the send checks every cell it spends against its creating transaction.
  const response = await cacheFirstTransaction(client, master.txHash);
  return response === undefined
    ? undefined
    : mintOrderOf(response.transaction, master, blockNumber);
}

/**
 * The mint order `transaction` created beside `master`, one of its outputs, dated by
 * `blockNumber`, the transaction's block; none when the master output isn't typed by the
 * order script, or the transaction holds no such order or, ambiguous, two. The scan's
 * origins and the history's orders both read it.
 */
export function mintOrderOf(
  transaction: ccc.Transaction,
  master: ccc.OutPoint,
  blockNumber: ccc.Num,
): OrderCell | undefined {
  const { txHash, index: masterIndex } = master;
  // Checked in the body, which the caller has checked against its hash, not in a scan
  // answer: a node could pair any cell with an order naming it.
  if (transaction.outputs[Number(masterIndex)]?.type?.eq(ORDER) !== true) {
    return undefined;
  }
  let origin: OrderCell | undefined;
  for (const [i, output] of [...transaction.outputCells].entries()) {
    // The master itself is never one: it is typed by the order script, not by iCKB.
    const index = BigInt(i);
    const cell = ccc.Cell.from({
      cellOutput: output.cellOutput,
      outputData: output.outputData,
      outPoint: { txHash, index },
    });
    // The mint shares the master's transaction, so the master's block dates it.
    const order = OrderCell.tryFrom(cell, blockNumber);
    if (
      order === undefined ||
      !isOrder(cell) ||
      !order.data.isMint() ||
      !order.getMaster().eq(master)
    ) {
      continue;
    }
    if (origin !== undefined) {
      // Two mint orders pointing at one master: the group is ambiguous, skip it.
      return undefined;
    }
    origin = order;
  }
  return origin;
}

function validatedPartial({
  group,
  ckbOut,
  udtOut,
}: Match["partials"][number]): Match["partials"][number] {
  const outPoint = group.order.cell.outPoint.toHex();
  if (!isOrder(group.order.cell)) {
    throw new Error(`Match order ${outPoint} is not an iCKB order`);
  }
  if (ckbOut < 0n) {
    throw new Error(`Match order ${outPoint} has negative CKB output`);
  }
  if (udtOut < 0n) {
    throw new Error(`Match order ${outPoint} has negative UDT output`);
  }
  return { group, ckbOut, udtOut };
}
