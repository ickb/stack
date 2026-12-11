import type { ccc } from "@ckb-ccc/core";
import type { BroadcastDeadline, LockUpPolicy } from "../dao.ts";
import type { DepositCell, ReceiptCell } from "../logic.ts";
import type { OrderGroup } from "../order/cells.ts";
import type { WithdrawalGroup } from "../owned_owner.ts";
import type { ExchangeRatio } from "../utils/utils.ts";

/**
 * Direction requested by a conversion transaction.
 */
export type ConversionDirection = "ckb-to-ickb" | "ickb-to-ckb";

/**
 * Composition category selected for a built conversion. Every conversion mints an order,
 * beside direct withdrawals or alone; a collection mints none.
 */
export type ConversionKind = "order" | "direct-plus-order" | "collect-only";

/**
 * Result of attempting to build a conversion transaction. A conversion carries its date and
 * costs; a collection only what it takes, so it has neither.
 */
export type ConversionTransactionResult =
  | ({
      ok: true;
      /** Completed transaction, funded from the signer's committed cells. `commitTransaction` signs and sends it. */
      tx: ccc.Transaction;
      /** The network fee completion priced, the most `commitTransaction` lets the signed transaction pay. */
      networkFee: bigint;
    } & (
      | { conversionKind: "collect-only" }
      | {
          /** Composition of the selected conversion path. */
          conversionKind: Exclude<ConversionKind, "collect-only">;
          /**
           * When this conversion alone is expected collectable: its direct claims and its
           * order's estimate. Positions already converting are dated by their own `readyAt`.
           */
          readyAt: Date;
          /**
           * Cell space: the CKB the cells this conversion creates for the wallet hold beyond
           * the amount, its order's and master's and its withdrawal owner cells'. Collecting
           * them returns it (sdk/docs/projection.md#cell-space).
           */
          cellSpace: bigint;
          /**
           * CKB the minted order gives up, in shannons: the CKB value of the amount it
           * carries less that of what its own ratio converts it to. A direct part pays none;
           * an iCKB-to-CKB dust order, priced above the default fee so a bot fills it, pays
           * more than the default fee.
           */
          conversionFee: bigint;
        }
    ))
  | {
      ok: false;
      reason: "amount-too-small";
      /**
       * The smallest amount this direction accepts at the current fee rate, in the
       * request's unit (CKB shannons or iCKB), so a caller can name it.
       */
      minimum: bigint;
    }
  | {
      ok: false;
      /**
       * Completion could not fund the cells and the fee from the given liquid cells, for the
       * last and smallest plan too.
       */
      reason: "insufficient-capacity";
      /** CCC's capacity error from the fee completion. */
      cause: ccc.ErrorTransactionInsufficientCapacity;
    }
  | {
      ok: false;
      /** The amount exceeds the balance. */
      reason: "insufficient-ckb" | "insufficient-ickb";
    }
  | {
      ok: false;
      /**
       * An amount of zero with nothing to collect: a transaction that would only compact
       * the account is not worth its fee. The state's `hasCollectable` tells beforehand.
       */
      reason: "nothing-to-collect";
    }
  | {
      ok: false;
      /**
       * An iCKB-to-CKB amount within the balance but past `ickbConvertible`, the iCKB one
       * transaction is offered. Each transaction compacts its share, so later ones take more.
       */
      reason: "exceeds-one-transaction";
    }
  | {
      ok: false;
      /**
       * A CKB-to-iCKB amount past what the next buy takes: with the wallet's own buys still
       * filling, more than 10M CKB, which would keep the bot filling past the margin the
       * order fee pays it before DAO growth wears it down
       * (sdk/docs/transaction_completion.md#the-buy-limit). `State.ckbConvertible` stops
       * there, so it names the most this wallet can buy now.
       */
      reason: "exceeds-buy-limit";
    }
  | {
      ok: false;
      /**
       * An input of the completed transaction is marked unusable in the signer's client
       * cache: a send not yet settled spends it. Build again once it commits.
       */
      reason: "inputs-pending";
    };

/**
 * Raw wallet-owned cells and grouped iCKB state sampled from L1.
 */
export interface AccountState {
  /** Plain capacity cells owned by the account locks, but no immature block reward. */
  capacityCells: ccc.Cell[];
  /** Native iCKB xUDT cells owned by the account locks. */
  nativeUdtCells: ccc.Cell[];
  /** Receipt cells owned by the account. */
  receipts: ReceiptCell[];
  /** Withdrawal groups owned by the account. */
  withdrawalGroups: WithdrawalGroup[];
}

/**
 * What a wallet shows of one read: the account's balances by where they stand, its Maxes,
 * its ongoing conversions, the pool and the DAO rate. A plain object: copying it with a
 * spread keeps what the build needs from the read, which no app reads
 * (sdk/docs/state_read.md).
 */
export interface State {
  /** The exchange ratio between CKB and iCKB at the read. */
  exchangeRatio: ExchangeRatio;
  /**
   * CKB in the wallet: all the account's liquid cells, plain and iCKB alike. The change
   * cells, an order's master cell and the fee a transaction funds come out of it too.
   */
  ckbNative: bigint;
  /** iCKB in the wallet: all the account's native iCKB cells. */
  ickbNative: bigint;
  /**
   * CKB ready to collect: the receipts, and the matured withdrawals and the orders to
   * collect that one transaction takes. The next transaction, or a build of amount zero,
   * brings it into the wallet; receipts past one transaction's share wait for later ones.
   */
  ckbCollectable: bigint;
  /** iCKB ready to collect: the receipts' and the collectable orders'. */
  ickbCollectable: bigint;
  /**
   * The cell space in `ckbCollectable`: the CKB its cells hold beyond what they convert,
   * which collecting returns as the request took it (sdk/docs/projection.md#cell-space).
   * The rest of `ckbCollectable` is the matured withdrawals' CKB and the orders' beyond
   * their cell space.
   */
  cellSpaceCollectable: bigint;
  /**
   * CKB still converting: in the withdrawals not yet matured and the orders still on the
   * book, ready ones past one transaction's share included.
   */
  ckbConverting: bigint;
  /** iCKB still converting: in the orders still on the book. */
  ickbConverting: bigint;
  /**
   * The most CKB a CKB-to-iCKB conversion can always take: the CKB the next transaction is
   * offered, its share of the wallet's cells and of what is collectable, less the cells and
   * fee of an order-only conversion, and at most what the next buy takes. A Max button's
   * amount; never negative.
   */
  ckbConvertible: bigint;
  /**
   * The most iCKB an iCKB-to-CKB conversion can take: the iCKB the next transaction is
   * offered, its share of the wallet's cells and of what is collectable. A Max button's
   * amount. It sets aside no CKB for the sale's own cells and fee, so a wallet without spare
   * CKB gets `insufficient-capacity` even here (sdk/docs/projection.md#max).
   */
  ickbConvertible: bigint;
  /**
   * Whether the next transaction has anything to collect. A conversion of amount zero is
   * that collection alone; with nothing to collect it is `nothing-to-collect`.
   */
  hasCollectable: boolean;
  /** The account's ongoing conversions, newest first: each leaves once all of it is collected. */
  positions: Position[];
  /** The CKB the pool deposits hold: their capacity plus the DAO interest to the read. */
  poolCkb: bigint;
  /**
   * The nominal yearly DAO rate, in percent (2.03 means 2.03%), from the live tip and its
   * parent: one block's growth of the accumulated rate times a year of blocks, not
   * compounded (sdk/docs/state_read.md).
   */
  apyPercent: number;
}

/**
 * One ongoing conversion: the parts its transaction created that the account still holds,
 * its order, its direct withdrawal requests or its receipts (sdk/docs/projection.md). One
 * still converting carries its date.
 */
export type Position = {
  /** The conversion's transaction. */
  txHash: ccc.Hex;
  direction: ConversionDirection;
  /**
   * What its transaction took in this direction, in the source unit: CKB in shannons, or
   * iCKB. Parts already collected count too, so it stays put as they are.
   */
  amount: bigint;
  /**
   * How far it is, from 0 to 1, estimated: an order by the fill its cell shows, a direct
   * withdrawal linearly in time from its request to its claim, a part collectable now or
   * already collected done; the parts weighted by their amount.
   */
  progress: number;
  /** The conversion's block time. */
  createdAt: Date;
} & (
  | {
      /** All of it is collectable now. */
      collectable: "all";
    }
  | {
      /**
       * How much of it is collectable now: `"some"` while other parts still convert, as when a direct withdrawal waits beside an order a bot already filled.
       * Collecting takes the collectable parts; the rest stays.
       */
      collectable: "none" | "some";
      /**
       * When its last converting part is expected collectable. A display date, which may
       * lie in the past: an estimate that ran out keeps its date until the part is collected.
       */
      readyAt: Date;
      /**
       * Whether it is overdue: its `readyAt` is at or before the tip, and its order is past
       * its own date, still one the bot would take, and left on the book for over an eighth
       * of an epoch without a fill. So a late position's date has always passed.
       */
      isLate: boolean;
    }
);

/** The sampled system: the part of a read that is the chain's, not the account's. */
export interface SystemState {
  /** The sampled tip's parent, the read's anchor. It may be stale after the scans complete. */
  tip: ccc.ClientBlockHeader;
  /** The fee rate for transactions. */
  feeRate: ccc.Num;
  exchangeRatio: ExchangeRatio;
  /** The CKB of one deposit worth `ICKB_DEPOSIT_CAP` iCKB at `exchangeRatio`. */
  depositCapacity: bigint;
  /** Every order past par on the book, the wallet's own included: what the bot can fill. */
  orderBook: OrderGroup[];
  /** Every iCKB pool deposit with its claim epoch at this tip: the CKB supply. */
  poolDeposits: DepositCell[];
  /**
   * The withdrawal timing rules every builder and the sender follow: `readState` takes no
   * policy, so a state it reads always carries the wallet's. (The bot's internal read
   * projects its own, `BOT_LOCK_UP`.)
   */
  lockUp: LockUpPolicy;
  /**
   * The most CKB the wallet's buys may leave the bot to fill, its own unfilled buys counted
   * first (sdk/docs/transaction_completion.md#the-buy-limit): `readState` sets the
   * wallet's. Absent, no limit: the bot's internal read sets none, since it never buys.
   */
  buyLimitCkb?: bigint;
  apyPercent: number;
}

/**
 * What the build, completion and the Node actors read of a state beyond what a wallet
 * shows: kept under the SDK's own key, never exported (src/internal.ts).
 */
export interface StateInternals
  extends
    SystemState,
    Pick<State, "hasCollectable" | "ckbConvertible" | "ickbConvertible"> {
  /**
   * The signer's recommended lock, read once with the state: it owns every output a
   * conversion creates for the wallet, its change included.
   */
  changeLock: ccc.Script;
  /**
   * The liquid cells the next transaction spends, every one: the account's largest plain
   * cells, then its iCKB cells with the most iCKB, up to that transaction's share of each
   * (`MAX_OFFERED_PLAIN_CELLS`, `MAX_OFFERED_ICKB_CELLS`). The rest wait for later ones.
   */
  cells: ccc.Cell[];
  /**
   * The receipts the next transaction completes, the largest first, up to its share
   * (`MAX_OFFERED_RECEIPTS`), valued by the read.
   */
  receipts: ReceiptCell[];
  /**
   * Matured withdrawal groups one transaction can complete: at most the deposit-header slots
   * the DAO script addresses (`DAO_HEADER_INDEX_LIMIT`), which the deposit headers hold alone.
   */
  readyWithdrawals: WithdrawalGroup[];
  /** Withdrawal groups still waiting for DAO maturity or for a header slot in a later turn. */
  pendingWithdrawals: WithdrawalGroup[];
  /**
   * Order groups the next transaction collects, budgeted as account value: at most the 128
   * one transaction melts.
   */
  availableOrders: OrderGroup[];
  /** Order groups still on the book, or ready but past the cap and collected in a later turn. */
  pendingOrders: OrderGroup[];
  /** `State.ckbNative` plus `State.ckbCollectable`: what a conversion may ask for. */
  ckbAvailable: bigint;
  /** `State.ickbNative` plus `State.ickbCollectable`. */
  ickbAvailable: bigint;
}

/** What the build keeps of its result for the send, under the SDK's own key. */
export interface BuildInternals {
  /**
   * The epoch the transaction must be broadcast before for its withdrawal requests to
   * claim at their sampled dates (`lockUp`); undefined when it requests none.
   */
  broadcastBefore: BroadcastDeadline | undefined;
}
