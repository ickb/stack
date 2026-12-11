import { ccc } from "@ckb-ccc/core";
import { buildBaseTransaction, buildConversionTransaction } from "../../../src/build.ts";
import { completeTransaction, type CompletionFailure } from "../../../src/complete.ts";
import type { ConversionKind } from "../../../src/conversion/types.ts";
import { internalsOf, withInternal } from "../../../src/internal.ts";
import { quoteOrder } from "../../../src/order/conversion.ts";
import { mint } from "../../../src/order/order.ts";
import { commitTransaction } from "../../../src/send/commit_transaction.ts";
import {
  createPublicClient,
  followCommit,
  verifyChainPreflight,
} from "../shared/chain.ts";
import { transactionShape } from "../shared/format.ts";
import { writeJsonLine } from "../shared/logging.ts";
import { CKB_RESERVE } from "../shared/reserve.ts";
import type { ActorIdentity, RuntimeConfig } from "../shared/runtime_config.ts";
import { keyAccount } from "../shared/signer.ts";
import { type Draw, drawTurn, type Override } from "./draw.ts";
import { MAX_LIVE_ORDERS, readStimulusState, type StimulusState } from "./state.ts";

/** Every way a turn ends; `committed` is the only one that proves stimulus reached the chain. */
type Outcome = "committed" | "unresolved" | "rejected" | "skipped" | "failed";

type Skip =
  | { reason: "nothing-to-spend" }
  | { reason: "live-order-cap"; live: number }
  | { reason: "unrepresentable-amount" }
  | { reason: "unfundable"; failure: CompletionFailure }
  | { reason: "conversion-not-buildable"; conversion: string };

/** Order and master output positions, or the SDK's conversion kind, of the sent transaction. */
type Action =
  { order: { outputs: [number, number] } } | { conversionKind: ConversionKind };

/**
 * The one JSON record a process writes; fields fill in as it advances, inside the `type`
 * and `timestamp` envelope shared with the bot's events.
 */
export interface StimulusLog {
  // The chain rides in the identity: the generator's line has no envelope that names it.
  // The address and lock join once the keys are read, so a failure before lacks them.
  identity?: Partial<ActorIdentity> & { chain: "testnet" };
  balance?: {
    CKB: { liquid: string; budget: string; reserve: string };
    ICKB: { budget: string };
  };
  orders?: StimulusState["orders"];
  draw?: Draw;
  outcome?: Outcome;
  /** Why the drawn action was not built. */
  skip?: Skip;
  /** Why the collection sent in its place was not built either. */
  collectSkip?: Skip;
  action?: Action;
  transactionShape?: ReturnType<typeof transactionShape>;
  txFee?: { fee: string; feeRate: ccc.Num };
  txHash?: ccc.Hex;
  error?: unknown;
}

type Built =
  // Each carries its send deadline under the SDK's key, as the build result does.
  { tx: ccc.Transaction; networkFee: bigint; action: Action } | { skip: Skip };

/**
 * One generator process: connect, check the chain, act at most once, then write its one
 * `stimulus.turn` line, whatever ended it, set the exit code on a failure and close the
 * client.
 */
export async function runStimulus({
  config: { chain, privateKeys, rpcUrls, rpcEndpoints },
  override,
  random,
}: {
  config: RuntimeConfig;
  override: Override;
  random: () => number;
}): Promise<void> {
  const startTime = new Date();
  const log: StimulusLog = { identity: { chain: "testnet", rpcEndpoints } };
  let clientOwner: ccc.Owner<ccc.Client> | undefined;
  try {
    clientOwner = createPublicClient(chain, rpcUrls);
    const client = clientOwner.value;
    await verifyChainPreflight(client, chain);
    const { signer, address, primaryLock } = await keyAccount(client, privateKeys);
    log.identity = { chain: "testnet", address, primaryLock, rpcEndpoints };
    await stimulate(signer, override, random, log);
  } catch (error) {
    log.outcome ??= "failed";
    log.error = error;
    process.exitCode = 1;
  } finally {
    writeJsonLine({
      type: "stimulus.turn",
      timestamp: startTime.toISOString(),
      ...log,
      elapsedMs: Date.now() - startTime.getTime(),
    });
    // Closes the sockets the client opened, so nothing keeps the finished turn alive.
    await clientOwner?.dispose();
  }
}

async function stimulate(
  signer: ccc.Signer,
  override: Override,
  random: () => number,
  log: StimulusLog,
): Promise<void> {
  const state = await readStimulusState(signer);
  Object.assign(log, { balance: balanceLog(state), orders: state.orders });
  const draw = drawTurn(state.budgets, override, random);
  Object.assign(log, { draw });
  let built: Built;
  if (draw === undefined) {
    built = { skip: { reason: "nothing-to-spend" } };
  } else if (draw.kind === "order" && state.orders.live >= MAX_LIVE_ORDERS) {
    built = { skip: { reason: "live-order-cap", live: state.orders.live } };
  } else {
    built = await build(signer, state, draw);
  }
  // Whatever stopped the drawn action, collecting what the account has keeps it liquid;
  // the SDK's zero-amount conversion is exactly that transaction.
  if ("skip" in built) {
    Object.assign(log, { skip: built.skip });
    const collection = await buildConversion(signer, state, "ckb-to-ickb", 0n);
    if ("skip" in collection) {
      Object.assign(log, { collectSkip: collection.skip, outcome: "skipped" });
      return;
    }
    built = collection;
  }
  await send(signer, state, built, log);
}

async function build(
  signer: ccc.Signer,
  state: StimulusState,
  draw: Draw,
): Promise<Built> {
  if (draw.kind === "conversion") {
    return buildConversion(signer, state, draw.direction, draw.amount);
  }
  const isCkb2Udt = draw.direction === "ckb-to-ickb";
  const amounts = isCkb2Udt
    ? { ckbValue: draw.amount, udtValue: 0n }
    : { ckbValue: 0n, udtValue: draw.amount };
  const quote = quoteOrder(state.exchangeRatio, isCkb2Udt, draw.amount, {
    fee: draw.fee,
  });
  if (!quote.ok) {
    return { skip: { reason: "unrepresentable-amount" } };
  }
  const { info } = quote;
  const internals = internalsOf(state);
  const base = buildBaseTransaction(ccc.Transaction.default(), internals);
  // The mint appends the order output then its master; completion only adds change after.
  const orderOutput = base.outputs.length;
  const tx = mint(base, internals.changeLock, info, amounts);
  const done = await completeTransaction(tx, {
    signer,
    state: internals,
  });
  // A draw the account cannot fund or fit in one transaction is a skip, as it is for the bot.
  if (!done.ok) {
    return { skip: { reason: "unfundable", failure: done } };
  }
  return withInternal(
    {
      tx: done.tx,
      networkFee: done.networkFee,
      action: { order: { outputs: [orderOutput, orderOutput + 1] } },
    },
    // An order requests no withdrawal, so it carries no send deadline.
    { broadcastBefore: undefined },
  );
}

async function buildConversion(
  signer: ccc.Signer,
  state: StimulusState,
  direction: Draw["direction"],
  amount: bigint,
): Promise<Built> {
  const result = await buildConversionTransaction(signer, state, direction, amount);
  return result.ok
    ? { ...result, action: { conversionKind: result.conversionKind } }
    : { skip: { reason: "conversion-not-buildable", conversion: result.reason } };
}

async function send(
  signer: ccc.Signer,
  state: StimulusState,
  built: Extract<Built, { tx: ccc.Transaction }>,
  log: StimulusLog,
): Promise<void> {
  const { tx, networkFee, action } = built;
  Object.assign(log, {
    action,
    transactionShape: transactionShape(tx),
    txFee: {
      fee: ccc.fixedPointToString(networkFee),
      feeRate: internalsOf(state).feeRate,
    },
  });
  // A pending step past the budget leaves the outcome `sent` set: unresolved.
  await followCommit(commitTransaction(signer, built), {
    sent: ({ txHash }) => {
      Object.assign(log, { txHash, outcome: "unresolved" });
    },
    failed: (step) => {
      if (!step.ok && step.reason === "rejected") {
        Object.assign(log, { outcome: "rejected" });
      }
    },
    committed: () => {
      Object.assign(log, { outcome: "committed" });
    },
  });
}

function balanceLog(state: StimulusState): NonNullable<StimulusLog["balance"]> {
  return {
    CKB: {
      liquid: ccc.fixedPointToString(state.ckbNative),
      budget: ccc.fixedPointToString(state.budgets.ckb),
      reserve: ccc.fixedPointToString(CKB_RESERVE),
    },
    ICKB: { budget: ccc.fixedPointToString(state.budgets.ickb) },
  };
}
