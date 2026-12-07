import { ccc } from "@ckb-ccc/core";
import { BOT_LOCK_UP, depositMaturity } from "../dao.ts";
import type { DepositCell } from "../logic.ts";
import type { OrderGroup } from "../order/cells.ts";
import { fillsWhole } from "../order/fill.ts";
import type { Info } from "../order/info.ts";
import { ckbFromUdt } from "../udt.ts";
import { ceilDiv, compareBigInt, type ValueComponents } from "../utils/utils.ts";
import type { StateInternals, SystemState } from "./types.ts";

/**
 * Input accepted by maturity estimation, either an order on the book or raw order data plus
 * values for one about to be placed.
 */
export type MaturityOrderInput =
  | OrderGroup
  | {
      info: Info;
      amounts: ValueComponents;
    };

/**
 * The bot's turn interval: its loop starts turns ten minutes apart, and the estimates assume it.
 * This is a modeling interval, not a bound on the runtime; see sdk/docs/pool_maturity_estimates.md.
 */
export const BOT_TURN_MS = 10n * 60n * 1000n;

/**
 * How far past its request a buy's date may lie: 84 turns. A buy's price is fixed when it is
 * placed, and iCKB gains on CKB at the DAO rate, so the order fee keeps a bot filling for
 * under two days; 14 hours keeps about two thirds of it
 * (sdk/docs/transaction_completion.md#the-buy-limit).
 */
export const BUY_DEADLINE_MS = 14n * 60n * 60n * 1000n;

/**
 * The estimated fill time of an order on the book or about to be placed. `takenDeposits`
 * are the pool deposits the same plan withdraws directly, which cannot fill its order leg
 * too. Dual-ratio orders never reach here: the scan drops them.
 *
 * @remarks An order on the book counts from its request's block, one about to be placed
 * from the tip, so a date stays put from one read to the next and a preview reads as the
 * order will once placed.
 */
export function maturity(
  o: MaturityOrderInput,
  system: SystemState,
  takenDeposits: readonly DepositCell[] = [],
): bigint {
  if ("info" in o) {
    const { info, amounts } = o;
    const anchor = system.tip.timestamp;
    return info.isCkb2Udt()
      ? ckbToIckbOrderMaturity(amounts.ckbValue, anchor, system)
      : ickbToCkbOrderMaturity(info, amounts.udtValue, anchor, system, takenDeposits);
  }
  const { info } = o.order.data;
  const anchor = o.header.timestamp;
  return info.isCkb2Udt()
    ? ckbToIckbOrderMaturity(o.origin.ckbUnoccupied, anchor, system)
    : ickbToCkbOrderMaturity(
        info,
        o.order.udtValue,
        anchor,
        system,
        takenDeposits,
        o.master.outPoint,
      );
}

/**
 * A buyer waits for the bot to mint: the bot mints one cap-sized deposit per turn once its
 * iCKB inventory is spent, and the inventory is unknown here, so the wait is one turn plus
 * one per whole cap of what the request asked, counted from it. The book is not read: a
 * queue model read at each tip moved every date with every read. The model does not
 * measure the bot's funds.
 */
function ckbToIckbOrderMaturity(
  amount: bigint,
  anchor: bigint,
  system: SystemState,
): bigint {
  return anchor + BOT_TURN_MS * (1n + amount / system.depositCapacity);
}

/**
 * The most CKB the wallet's next buy takes: the largest amount `ckbToIckbOrderMaturity`
 * dates within {@link BUY_DEADLINE_MS} of its request, less the CKB still unfilled in the
 * wallet's own buys the bot would fill, never negative. It inverts that formula, so it
 * changes with it. The bot fills the newer, better-priced buys first, so an own buy still waiting would be
 * left past its margin by the next; a buy no bot fills is collected and takes none
 * (sdk/docs/transaction_completion.md#the-buy-limit).
 */
export function maxBuyCkb({
  depositCapacity,
  pendingOrders,
  exchangeRatio,
  feeRate,
}: Pick<
  StateInternals,
  "depositCapacity" | "pendingOrders" | "exchangeRatio" | "feeRate"
>): bigint {
  const waiting = pendingOrders
    .filter((group) => fillsWhole(group, true, exchangeRatio, feeRate))
    .reduce((ckb, group) => ckb + group.order.ckbUnoccupied, 0n);
  return ccc.numMax((BUY_DEADLINE_MS / BOT_TURN_MS) * depositCapacity - 1n - waiting, 0n);
}

/**
 * A seller waits for CKB: one deposit's worth of assumed working capital at the anchor,
 * zeroed when a fillable seller, this one included, has sat beyond the threshold, plus
 * dated pool supply. Return the first date covering demand, plus a turn. Insufficient
 * supply falls back to the last date, which waits on no DAO growth: the pool always covers
 * an ask at or below par, and an ask above par is never fillable whole, so it is collectable and
 * never dated here. `self` is the order's master when it is on the book: the master names
 * the order for its whole life, where the order cell moves with every fill. The bot's
 * balance isn't read: naming an operator wallet in a published library would turn a key
 * rotation into an SDK release. Left out, so the date runs optimistic under sustained
 * selling: requests already in flight; wallet plans withdrawing up to seven days ahead
 * (WALLET_LOCK_UP) while the bot looks an hour ahead; a deposit rolling a cycle while the
 * bot is down; the iCKB the bot keeps per claim cluster.
 */
function ickbToCkbOrderMaturity(
  info: Info,
  amount: bigint,
  anchor: bigint,
  system: SystemState,
  takenDeposits: readonly DepositCell[],
  self?: ccc.OutPoint,
): bigint {
  const fillableSellers = system.orderBook.filter((group) =>
    fillsWhole(group, false, system.exchangeRatio, system.feeRate),
  );
  const sellersAhead = fillableSellers
    .filter((group) => self === undefined || !group.master.outPoint.eq(self))
    .filter((group) => info.udtToCkb.compare(group.order.data.info.udtToCkb) <= 0)
    .reduce((udt, group) => udt + group.udtValue, 0n);
  // The CKB an order has already received belongs to its earlier fills; what it still
  // needs is the remaining iCKB at its price.
  const needed =
    ceilDiv(amount * info.udtToCkb.udtScale, info.udtToCkb.ckbScale) +
    ckbFromUdt(sellersAhead, system.exchangeRatio);
  const taken = new Set(takenDeposits.map((deposit) => deposit.cell.outPoint.toHex()));
  const steps = [
    {
      // This order counts too: a seller the bot keeps leaving shows the shortage as well.
      ckbValue: fillableSellers.some((group) => sits(group, system))
        ? 0n
        : system.depositCapacity,
      at: anchor,
    },
    // A claim the bot can no longer request in time rolls a cycle: the bot's rule, not the
    // caller's, since the bot is the one making the requests.
    ...system.poolDeposits
      .filter((deposit) => !taken.has(deposit.cell.outPoint.toHex()))
      .map((deposit) => ({
        ckbValue: deposit.ckbValue,
        at: depositMaturity(deposit.claimEpoch, system.tip, BOT_LOCK_UP).maturity.toUnix(
          system.tip,
        ),
      }))
      .toSorted((left, right) => compareBigInt(left.at, right.at)),
  ];
  let supply = 0n;
  let at = anchor;
  for (const step of steps) {
    supply += step.ckbValue;
    at = step.at;
    if (supply >= needed) {
      break;
    }
  }
  return at + BOT_TURN_MS;
}

/**
 * Whether the order has gone unfilled for more than an eighth of an epoch in blocks, about
 * three ten-minute turns, since it was placed or last filled: the bot has seen it and left
 * it. A turn alone left no margin, since an order placed just after a turn waits a turn to
 * be seen, and a failed turn adds the restart delay. Counting from the last fill keeps an
 * order the bot fills a little every turn from reading as a shortage.
 */
export function sits(group: OrderGroup, { tip }: SystemState): boolean {
  return tip.number - group.order.blockNumber > tip.epoch.denominator / 8n;
}
