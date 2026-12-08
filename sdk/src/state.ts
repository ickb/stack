import { ccc } from "@ckb-ccc/core";
import { projectState } from "./conversion/projection.ts";
import type { AccountState, State, SystemState } from "./conversion/types.ts";
import { assertFresh, tipMaxAgeMs, WALLET_LOCK_UP, type LockUpPolicy } from "./dao.ts";
import { wholePositions } from "./history.ts";
import { findDeposits, receiptsFrom } from "./logic.ts";
import type { OrderGroup } from "./order/cells.ts";
import { findOrders } from "./order/order.ts";
import { withdrawalGroupsFrom } from "./owned_owner.ts";
import { ckbFromUdt, exchangeRatioAt, ICKB_DEPOSIT_CAP, isUdt } from "./udt.ts";
import { signerAccountLocks } from "./utils/signer.ts";
import {
  findCells,
  headersByNumber,
  isPlainCapacityCell,
  unique,
  type ExchangeRatio,
  type ScannedCell,
} from "./utils/utils.ts";
import { verifiedClient } from "./utils/verified_client.ts";

/**
 * The most CKB a wallet's buys may leave the bot to fill, its own unfilled buys counted
 * first: a fixed amount, the one users see (sdk/docs/transaction_completion.md#the-buy-limit).
 */
const WALLET_BUY_LIMIT_CKB = ccc.fixedPointFrom(10_000_000);

/**
 * Reads the signer's whole state: the system at the sampled tip's parent, the account of
 * every lock the signer's addresses hold, its own orders, and the totals a wallet shows and
 * plans with, under the wallet's withdrawal timing rules and buy limit.
 *
 * @remarks The signer's locks are asked again on every call, so a wallet that adds an
 * address is scanned whole at the next read. Its recommended lock, kept with the state, owns
 * every output a conversion of this state creates.
 */
export async function readState(signer: ccc.Signer): Promise<State> {
  const locks = await signerAccountLocks(signer);
  const client = verifiedClient(signer.client);
  const { system, userOrders, account } = await readRawState(
    client,
    locks,
    WALLET_LOCK_UP,
  );
  const state = projectState(
    { ...system, buyLimitCkb: WALLET_BUY_LIMIT_CKB },
    account,
    userOrders,
    locks[0],
  );
  state.positions = await wholePositions(client, locks, state.positions);
  return state;
}

/**
 * Reads system, user-order, and account state at the sampled tip's parent, under the
 * caller's withdrawal timing rules (`BOT_LOCK_UP` or `WALLET_LOCK_UP`) and, when given, a
 * positive fee rate cap that replaces CCC's ceiling.
 *
 * @remarks Every read goes through `verifiedClient` and the tip's parent is bounded by the
 * policy's slack, so a caller passes a plain client, or its own verified one to share its
 * reads, as `readState` does with the position reads. Every read is complete and uncapped: a
 * large book or pool costs a slower read, never a partial or failed one. Each account lock
 * is enumerated by one uncached unfiltered exact-lock scan and classified client-side.
 */
export async function readRawState(
  plainClient: ccc.Client,
  locks: ccc.Script[],
  lockUp: LockUpPolicy,
  maxFeeRate?: ccc.NumLike,
): Promise<{
  system: SystemState;
  userOrders: OrderGroup[];
  account: AccountState;
}> {
  const client = verifiedClient(plainClient);
  // The scans and the fee rate need no tip, so they start beside its two reads; only the
  // valuations that take the tip wait for it. Both reads are awaited here as well, so a
  // failed one is handled even while every scan is still running. A scan may then list a
  // cell from a block past the parent, as it could from the live tip's block, and each
  // reader tolerates it: a deposit's claim rolls a cycle and its interest reads a shade low,
  // a request isn't ready yet, an order isn't sitting, and a receipt or a position's history
  // reads its own block. A scan that answers first may miss a spend the parent includes, as
  // a lagging indexer could: the node refuses that dead input, and the next read sees it.
  const liveRead = client.getTipHeader();
  const tipRead = readTip(client, liveRead, lockUp);
  const [live, tip, poolDeposits, orders, feeRate, accounts] = await Promise.all([
    liveRead,
    tipRead,
    findDeposits(client, tipRead),
    findOrders(client),
    // CCC clamps the sampled median at the cap, the connector's chosen rate too. A given cap
    // replaces CCC's default ceiling, on purpose: the caller's cap is the ceiling; an absent
    // one leaves that default.
    client.getFeeRate(undefined, { maxFeeRate }),
    Promise.all(
      [...unique(locks)].map(async (lock) => readLockCells(client, lock, tipRead)),
    ),
  ]);
  const exchangeRatio = exchangeRatioAt(tip);
  return {
    system: {
      feeRate,
      tip,
      exchangeRatio,
      depositCapacity: ckbFromUdt(ICKB_DEPOSIT_CAP, exchangeRatio),
      // One book, two filters: the market side is every order
      // past par, the wallet's own included, since the bot fills by price, not by owner.
      orderBook: orders.filter((group) => isPastPar(group, exchangeRatio)),
      poolDeposits,
      lockUp,
      apyPercent: apyPercent(live, tip),
    },
    userOrders: orders.filter((group) => group.isOwner(...locks)),
    account: {
      capacityCells: accounts.flatMap((account) => account.capacityCells),
      nativeUdtCells: accounts.flatMap((account) => account.nativeUdtCells),
      receipts: accounts.flatMap((account) => account.receipts),
      withdrawalGroups: accounts.flatMap((account) => account.withdrawalGroups),
    },
  };
}

/** The live tip's parent, the header the read is priced at, checked as linked and fresh. */
async function readTip(
  client: ccc.Client,
  liveRead: PromiseLike<ccc.ClientBlockHeader>,
  lockUp: LockUpPolicy,
): Promise<ccc.ClientBlockHeader> {
  const live = await liveRead;
  // The live tip can still lose a one-block race, and a transaction naming it as a header
  // dep is then refused after signing; every recorded fork was one block deep.
  const tip = await client.getHeaderByNumber(live.number - 1n);
  if (tip?.hash !== live.parentHash) {
    throw new Error(
      `Block ${String(live.number - 1n)} is not the parent of tip ${live.hash}`,
    );
  }
  // The age bound is on the header the read is priced at: a fresh tip a node invented can
  // name any old block as its parent.
  assertFresh(tip, tipMaxAgeMs(lockUp));
  return tip;
}

/**
 * The nominal yearly DAO rate, in percent, not compounded, from the live tip and its parent:
 * the growth of the accumulated rate over that one block, times 6 × 365 epochs of the live
 * header's length (sdk/docs/state_read.md#pool-and-apy). The rate grows each block by its
 * share of its epoch's secondary issuance (nervosnetwork/ckb util/dao), so one block of
 * growth gives the rate without the noise of block timestamps. The live header's length
 * counts, since its block is the one the growth was issued in: across an epoch boundary
 * the parent's would be the previous epoch's.
 */
export function apyPercent(
  live: ccc.ClientBlockHeader,
  parent: ccc.ClientBlockHeader,
): number {
  // In bigint at 10^12 of a percent, then one conversion to a number.
  const scale = 10n ** 12n;
  const yearly = (live.dao.ar - parent.dao.ar) * live.epoch.denominator * 6n * 365n;
  return Number((yearly * 100n * scale) / parent.dao.ar) / Number(scale);
}

/** Every Stack cell one lock owns, classified from a single exact-lock scan. */
async function readLockCells(
  client: ccc.Client,
  lock: ccc.Script,
  tip: PromiseLike<ccc.ClientBlockHeader>,
): Promise<AccountState> {
  const scanned = await findCells(client, {
    script: lock,
    scriptType: "lock",
    scriptSearchMode: "exact",
    withData: true,
  });
  const [capacityCells, receipts, withdrawalGroups] = await Promise.all([
    matureCells(
      client,
      scanned.filter(({ cell }) => isPlainCapacityCell(cell)),
      tip,
    ),
    receiptsFrom(client, scanned),
    withdrawalGroupsFrom(client, scanned, tip),
  ]);
  return {
    capacityCells,
    nativeUdtCells: scanned.map(({ cell }) => cell).filter((cell) => isUdt(cell)),
    receipts,
    withdrawalGroups,
  };
}

/**
 * Consensus refuses a block reward as an input until the tip reaches its block's epoch plus
 * this (nervosnetwork/ckb spec/src/consensus.rs CELLBASE_MATURITY).
 */
const REWARD_MATURITY = ccc.Epoch.from([4n, 0n, 1n]);

/**
 * The plain cells a transaction can spend now: every one but a block reward that has not
 * matured at the tip (sdk/docs/state_read.md#block-rewards). A reward is an output of its
 * block's first transaction; it can carry no type or data, so only plain cells are checked.
 * Consensus also exempts genesis, but a genesis reward reads as mature from epoch 4 on.
 */
async function matureCells(
  client: ccc.Client,
  plain: readonly ScannedCell[],
  tipRead: PromiseLike<ccc.ClientBlockHeader>,
): Promise<ccc.Cell[]> {
  const isReward = ({ txIndex }: ScannedCell): boolean => txIndex === 0n;
  const [headers, tip] = await Promise.all([
    headersByNumber(
      client,
      plain.filter(isReward).map(({ blockNumber }) => blockNumber),
    ),
    tipRead,
  ]);
  return plain
    .filter(
      (scanned) =>
        !isReward(scanned) ||
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- every reward's block was read above.
        tip.epoch.ge(headers.get(scanned.blockNumber)!.epoch.add(REWARD_MATURITY)),
    )
    .map(({ cell }) => cell);
}

/** An order the market can fill at a gain: priced past the DAO ratio on its matchable side. */
function isPastPar(group: OrderGroup, exchangeRatio: ExchangeRatio): boolean {
  const { order } = group;
  const { info } = order.data;
  return (
    (order.isCkb2UdtMatchable() && info.ckbToUdt.compare(exchangeRatio) < 0) ||
    (order.isUdt2CkbMatchable() && info.udtToCkb.compare(exchangeRatio) > 0)
  );
}
