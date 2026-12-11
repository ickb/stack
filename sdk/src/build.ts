import { ccc } from "@ckb-ccc/core";
import {
  completeFirstFundable,
  completeTransaction,
  type CompletionFailure,
} from "./complete.ts";
import { minimumOrderAmount } from "./conversion/estimate.ts";
import {
  ckbToIckbConversionPlans,
  ickbToCkbConversionPlans,
} from "./conversion/plans.ts";
import { cellSpaceOf, maxBuyCkb } from "./conversion/projection.ts";
import type {
  ConversionDirection,
  ConversionTransactionResult,
  State,
  StateInternals,
} from "./conversion/types.ts";
import { broadcastDeadline } from "./dao.ts";
import { internalsOf, withInternal } from "./internal.ts";
import { completeDeposit, type DepositCell } from "./logic.ts";
import { isCkbToIckb } from "./order/conversion.ts";
import { melt, mint } from "./order/order.ts";
import { requestWithdrawal, withdraw } from "./owned_owner.ts";

/** What every own transaction collects along: the state's collectable positions. */
type CollectSteps = Pick<
  StateInternals,
  "availableOrders" | "receipts" | "readyWithdrawals"
>;

/**
 * Builds and completes one conversion transaction from a read state.
 *
 * @remarks
 * Every branch returns a transaction funded from the signer's committed cells: a CKB amount
 * has one plan, an order; an iCKB amount has the prefixes of the greedy withdrawal selection
 * with their rebuilt remainder order, completed most direct first, and the first fundable
 * one wins, so a wallet short of CKB degrades to fewer withdrawals plus a larger standing
 * order rather than failing. Failure results are
 * expected planning outcomes; when no plan can be funded the last shortfall is the result,
 * `insufficient-capacity`. An iCKB amount past what one transaction is offered is
 * `exceeds-one-transaction`, a CKB amount past what the next buy takes `exceeds-buy-limit`,
 * both before any plan. A completed transaction with an input
 * the signer's client cache marks unusable, spent by a send still pending, is
 * `inputs-pending`: build again once it settles; the commit checks again before the wallet
 * prompt (sdk/docs/signing_and_broadcast.md).
 * Misuse throws: a state `readState` of this SDK did not return ("state missing"), a
 * negative amount (`RangeError`) and a direction that is neither of the two (`TypeError`).
 *
 * @param signer - Prepares the transaction for its lock while completion prices the fee,
 * and names the chain through its client; the send signs with it. The cells the
 * transaction is funded from and the change lock that owns its outputs come from `state`.
 * @param state - The state the conversion is planned from, as `readState` returned it or
 * a spread copy. The build takes no cells or outputs from the caller: caller inputs would
 * need room in the input shares, which already fill the 2,048 the iCKB xUDT script allows,
 * and a contended input of another protocol would get the conversion rejected; caller
 * outputs would stop Max from holding, and a rejected conversion would cancel the app's
 * action with it.
 * @param amount - The input amount in the source asset; zero builds the collection alone,
 * which does not use `direction` beyond checking it is one of the two.
 */
export async function buildConversionTransaction(
  signer: ccc.Signer,
  state: State,
  direction: ConversionDirection,
  amount: bigint,
): Promise<ConversionTransactionResult> {
  if (amount < 0n) {
    throw new RangeError("Conversion amount is negative");
  }
  // Checked before the collection branch too: a misspelled direction is misuse at any amount.
  const ckbToIckb = isCkbToIckb(direction);
  const internals = internalsOf(state);
  if (ckbToIckb && amount > internals.ckbAvailable) {
    return { ok: false, reason: "insufficient-ckb" };
  }
  if (!ckbToIckb && amount > internals.ickbAvailable) {
    return { ok: false, reason: "insufficient-ickb" };
  }
  // Every iCKB-to-CKB plan spends the whole amount in iCKB, so none completes past what one
  // transaction is offered. The CKB side's Max also sets aside cells and a fee, so its gap
  // stays completion's insufficient-capacity.
  if (!ckbToIckb && amount > internals.ickbConvertible) {
    return { ok: false, reason: "exceeds-one-transaction" };
  }
  // Against the limit itself, not the CKB Max: past a Max the cells and fee bound, the
  // reason stays completion's insufficient-capacity. A read without a limit refuses none.
  if (ckbToIckb && amount > (maxBuyCkb(internals) ?? amount)) {
    return { ok: false, reason: "exceeds-buy-limit" };
  }
  const result =
    amount === 0n
      ? await buildCollectOnlyConversion(signer, internals)
      : await buildConversion(signer, internals, amount, ckbToIckb);
  if (result.ok && (await spendsPending(signer.client, result.tx))) {
    return { ok: false, reason: "inputs-pending" };
  }
  return result;
}

/**
 * Whether the client cache marks an input of `tx` unusable: a send through CCC or
 * `commitTransaction` that the chain has not settled spends it. The state read lists
 * committed cells only, so without this the conversion would race that send for the cell.
 * The build checks, then the commit again before the wallet prompt.
 * The cache only refuses here: it never values a cell or adds one. Rejected: leaving marks to
 * the app, which then must know the race; excluding marked cells from the balances or Max,
 * where a stale mark would hide funds; a cache of the SDK's own, whose marks no app send sees.
 */
export async function spendsPending(
  client: ccc.Client,
  tx: ccc.Transaction,
): Promise<boolean> {
  const marks = await Promise.all(
    tx.inputs.map(async ({ previousOutput }) => client.cache.isUnusable(previousOutput)),
  );
  return marks.includes(true);
}

async function buildCollectOnlyConversion(
  signer: ccc.Signer,
  state: StateInternals,
): Promise<ConversionTransactionResult> {
  // A transaction that would only compact the account is not worth its fee.
  if (!state.hasCollectable) {
    return { ok: false, reason: "nothing-to-collect" };
  }
  const tx = buildBaseTransaction(ccc.Transaction.default(), state);
  const done = await completeTransaction(tx, { signer, state });
  if (!done.ok) {
    return buildFailure(done);
  }
  return withInternal(
    { ...done, conversionKind: "collect-only" as const },
    // A collection requests no withdrawal, so it carries no send deadline.
    { broadcastBefore: undefined },
  );
}

/**
 * Builds one direction's conversion: its plans, most direct first, the first fundable one
 * completed. A plan's direct part is its withdrawal requests, none for a CKB amount, and the
 * request step adds nothing for none.
 */
async function buildConversion(
  signer: ccc.Signer,
  state: StateInternals,
  amount: bigint,
  ckbToIckb: boolean,
): Promise<ConversionTransactionResult> {
  const lock = state.changeLock;
  // A plan is dropped only for a remainder order that is zero or unrepresentable.
  const plans = ckbToIckb
    ? ckbToIckbConversionPlans(state, amount)
    : ickbToCkbConversionPlans(state, amount);
  if (plans.length === 0) {
    return {
      ok: false,
      reason: "amount-too-small",
      minimum: minimumOrderAmount(ckbToIckb, state),
    };
  }
  const done = await completeFirstFundable(plans, async (candidate) => {
    const partial = buildBaseTransaction(ccc.Transaction.default(), state, {
      deposits: candidate.selectedDeposits,
      lock,
    });
    return completeTransaction(
      mint(partial, lock, candidate.order.estimate.info, candidate.order.amounts),
      { signer, state },
    );
  });
  if (!done.ok) {
    return buildFailure(done);
  }
  const { candidate: plan, tx, networkFee } = done;
  return withInternal(
    {
      ok: true as const,
      tx,
      networkFee,
      readyAt: new Date(Number(plan.readyAt)),
      conversionKind:
        plan.selectedDeposits.length > 0
          ? ("direct-plus-order" as const)
          : ("order" as const),
      // Collected cells are inputs: the outputs with cell space are the ones it creates.
      cellSpace: [...tx.outputCells].reduce((sum, cell) => sum + cellSpaceOf(cell), 0n),
      conversionFee: plan.order.estimate.ckbFee,
    },
    {
      broadcastBefore: broadcastDeadline(
        plan.selectedDeposits.map(({ claimEpoch }) => claimEpoch),
        state.lockUp,
      ),
    },
  );
}

/**
 * Adds the state's collect steps to a partial transaction: the withdrawal requests when
 * given, then the collectable orders, the receipts, and the ready withdrawals.
 *
 * @remarks
 * The result is still partial. Callers should use `completeTransaction` (complete.ts)
 * before signing and sending. The withdrawals move their deposit headers to the front of
 * `headerDeps`, so the given transaction must not reference a header by position.
 */
export function buildBaseTransaction(
  txLike: ccc.TransactionLike,
  steps: CollectSteps,
  withdrawalRequest?: { deposits: DepositCell[]; lock: ccc.Script },
): ccc.Transaction {
  // Each step returns the transaction unchanged when it has nothing to add.
  let tx = ccc.Transaction.from(txLike);
  if (withdrawalRequest !== undefined) {
    tx = requestWithdrawal(tx, withdrawalRequest.deposits, withdrawalRequest.lock);
  }
  tx = melt(tx, steps.availableOrders);
  tx = completeDeposit(tx, steps.receipts);
  return withdraw(tx, steps.readyWithdrawals);
}

/**
 * The build's value for a failed completion: a shortfall is the caller's to show. The DAO
 * output limit throws instead: a walk's last plans have at most four outputs, so ending on it
 * is a defect.
 */
function buildFailure(
  failure: CompletionFailure,
): Exclude<CompletionFailure, { reason: "dao-output-limit" }> {
  if (failure.reason === "dao-output-limit") {
    throw new Error("The last plan exceeds the DAO output limit");
  }
  return failure;
}
