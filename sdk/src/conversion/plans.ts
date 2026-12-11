import { ccc } from "@ckb-ccc/core";
import { DAO_OUTPUT_LIMIT } from "../dao.ts";
import { readyDeposits, type DepositCell } from "../logic.ts";
import { quoteOrder } from "../order/conversion.ts";
import type { ValueComponents } from "../utils/utils.ts";
import {
  datedEstimate,
  estimateIckbToCkbOrder,
  orderFeeThreshold,
  type ConversionOrderEstimate,
} from "./estimate.ts";
import { sumUdt } from "./projection.ts";
import type { StateInternals } from "./types.ts";
import {
  fitWithdrawalDeposits,
  ringSurplusDepositFilter,
  sortByClaim,
} from "./withdrawal_ring.ts";

export interface ConversionOrder {
  amounts: ValueComponents;
  estimate: ConversionOrderEstimate;
}

/**
 * One candidate conversion: the selected deposits' withdrawal requests for iCKB to CKB,
 * none for CKB to iCKB, and the order for the rest.
 */
export interface ConversionPlan {
  selectedDeposits: DepositCell[];
  /** When the conversion alone is expected collectable, in unix milliseconds. */
  readyAt: bigint;
  order: ConversionOrder;
}

// The planner starts at the most withdrawal requests `DAO_OUTPUT_LIMIT` holds, a request
// and its owner marker each, beside the order, its master, the CKB change and the iCKB
// change: 30.
const MAX_PLANNED_REQUESTS = (DAO_OUTPUT_LIMIT - 4) / 2;

/**
 * The one CKB-to-iCKB plan: the whole amount as an order, or none when it is
 * unrepresentable or pays less than the order fee threshold. A buy never deposits
 * directly, so the bot keeps the pool's maturities spread out
 * (sdk/docs/transaction_completion.md#buys-are-orders).
 */
export function ckbToIckbConversionPlans(
  state: StateInternals,
  amount: bigint,
): ConversionPlan[] {
  const amounts = { ckbValue: amount, udtValue: 0n };
  const quote = quoteOrder(state.exchangeRatio, true, amount);
  if (!quote.ok || quote.ckbFee < orderFeeThreshold(state)) {
    return [];
  }
  const estimate = datedEstimate(quote, amounts, state);
  return [
    { selectedDeposits: [], readyAt: estimate.maturity, order: { amounts, estimate } },
  ];
}

/**
 * Plans every prefix of the greedy ready-deposit selection, longest first, the remainder as
 * an order: direct withdrawals are free and their claim date certain, an order pays a fee
 * and waits for the bot, so the completion walk takes the most direct plan it can fund. A
 * prefix that would leave no order is skipped, so the next one, a deposit shorter, carries it.
 * The prefix shape keeps ring classification frozen: a prefix of surplus deposits stays
 * surplus with the same anchors pinned. The ring is classified once, from the pool before
 * the withdrawal: a withdrawal can only lower the segment count, then segments merge whole,
 * so this errs toward too many anchors near a band edge and never leaves a segment
 * uncovered. It's advice, not a guard, since any iCKB holder can withdraw any deposit.
 * Greedy selection can leave a larger remainder order than a best-fit search; capped
 * deposits and the bot's regular deposit sizes keep that cost small.
 */
export function ickbToCkbConversionPlans(
  state: StateInternals,
  amount: bigint,
): ConversionPlan[] {
  const { tip, lockUp, poolDeposits } = state;
  const ready = readyDeposits(poolDeposits, tip, lockUp);
  const isSurplus = ringSurplusDepositFilter(poolDeposits, ready);
  const deposits = fitWithdrawalDeposits(
    sortByClaim(ready.filter(isSurplus)),
    amount,
    MAX_PLANNED_REQUESTS,
  );
  const plans: ConversionPlan[] = [];
  for (let count = deposits.length; count >= 0; count -= 1) {
    const plan = ickbToCkbConversionPlan(state, amount, deposits.slice(0, count));
    if (plan !== undefined) {
      plans.push(plan);
    }
  }
  return plans;
}

function ickbToCkbConversionPlan(
  state: StateInternals,
  amount: bigint,
  selectedDeposits: DepositCell[],
): ConversionPlan | undefined {
  let readyAt = state.tip.timestamp;
  // Selected deposits are ready, so their sampled claim is their date: depositMaturity
  // never reads a rolled claim as ready, whatever the policy window.
  for (const deposit of selectedDeposits) {
    readyAt = ccc.numMax(readyAt, deposit.claimEpoch.toUnix(state.tip));
  }
  // Every conversion mints an order (sdk/docs/transaction_completion.md#always-an-order); a
  // zero remainder quotes as unrepresentable, so the estimate drops this plan.
  const amounts = { ckbValue: 0n, udtValue: amount - sumUdt(selectedDeposits) };
  // The deposits this plan withdraws directly cannot fill its order leg too.
  const estimate = estimateIckbToCkbOrder(amounts, state, selectedDeposits);
  if (estimate === undefined) {
    return undefined;
  }
  return {
    selectedDeposits,
    readyAt: ccc.numMax(readyAt, estimate.maturity),
    order: { amounts, estimate },
  };
}
