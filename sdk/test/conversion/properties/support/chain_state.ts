/**
 * States for the conversion property suites: every cell is an output of a transaction this
 * chain holds, so the build, the completion and the send's verified reads all resolve it,
 * and each test can value an input from the chain apart from the SDK.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run, for example
 * `VITEST_FC_SEED=42 pnpm vitest run sdk/test/conversion/properties`.
 */
import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import { byte32FromByte, genesisHeader, script } from "@ickb/testkit";
import fc from "fast-check";
import {
  DAO,
  ICKB_LOGIC,
  ICKB_UDT,
  ORDER,
  OWNED_OWNER,
} from "../../../../src/constants.ts";
import {
  MAX_COLLECTED_ORDERS,
  MAX_OFFERED_ICKB_CELLS,
  MAX_OFFERED_PLAIN_CELLS,
  MAX_OFFERED_RECEIPTS,
  projectState,
} from "../../../../src/conversion/projection.ts";
import type {
  ConversionDirection,
  State,
  StateInternals,
  SystemState,
} from "../../../../src/conversion/types.ts";
import {
  DAO_DEPOSIT_DATA,
  DAO_HEADER_INDEX_LIMIT,
  WALLET_LOCK_UP,
} from "../../../../src/dao.ts";
import { internalsOf } from "../../../../src/internal.ts";
import {
  encodeReceiptData,
  receiptCell,
  type DepositCell,
  type ReceiptCell,
} from "../../../../src/logic.ts";
import { OrderCell, OrderGroup } from "../../../../src/order/cells.ts";
import { Info } from "../../../../src/order/info.ts";
import { OrderData } from "../../../../src/order/order_data.ts";
import { OwnerDataCodec, WithdrawalGroup } from "../../../../src/owned_owner.ts";
import { ckbFromUdt, ICKB_DEPOSIT_CAP } from "../../../../src/udt.ts";
import { headerLike, ratio } from "../../../transaction/base/support/sdk_core_support.ts";

// This package is browser-safe and loads no node types; declare the one node global the
// seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

/** Applies the shared run count and the `VITEST_FC_SEED` override. */
export function configureProperties(numRuns: number): void {
  const seedText = process.env["VITEST_FC_SEED"];
  fc.configureGlobal({
    numRuns,
    ...(seedText === undefined ? {} : { seed: Number(seedText) }),
  });
}

/**
 * Each run builds and completes up to a few thousand inputs, some walks dozens of times, so
 * a slow machine stops early rather than stalling the gate; a counterexample found by then
 * is still reported, shrunk as far as the time allowed.
 */
export const RUN_BUDGET = { plugins: [fc.interruptAfterTimeLimit(2500)] };

/** The account's lock: the signer's, and the change lock of every state. */
export const LOCK = script("11");

/** The witnesses root every block here has: the proofs below need only one. */
const WITNESSES_ROOT = byte32FromByte("c1");
/** The genesis accumulated rate; a request block's rate is above it, so requests earn. */
const BASE_AR = 10n ** 16n;
// Fresh, since a state read and a send both refuse an old tip.
const TIP = headerLike(1_000_000n, {
  epoch: [10n, 0n, 1n],
  dao: { c: 0n, ar: BASE_AR * 2n, s: 0n, u: 0n },
  timestamp: BigInt(Date.now()),
});

/** One account: each kind's cells, each a share's worth or a few. */
export interface AccountSpec {
  plain: bigint[];
  ickb: Array<{ udt: bigint; capacity: bigint }>;
  /** Each receipt's deposit amount. */
  receipts: bigint[];
  /** Each ready withdrawal request's capacity, and its block's interest in basis points. */
  withdrawals: Array<{ capacity: bigint; interestBps: bigint }>;
  /** Each fulfilled order's iCKB. */
  orders: bigint[];
  /** Each ready pool deposit's iCKB, worth its CKB one to one. */
  pool: bigint[];
}

/** A state and the chain that holds every cell it names. */
export interface ChainState {
  chain: Chain;
  state: State;
  internals: StateInternals;
}

/** The transactions and headers a node would serve for one state. */
export class Chain {
  private readonly transactions = new Map<ccc.Hex, ccc.Transaction>();
  private readonly headers = new Map<ccc.Num, ccc.ClientBlockHeader>([[TIP.number, TIP]]);
  /** The block each transaction is committed in. */
  private readonly blocks = new Map<ccc.Hex, ccc.ClientBlockHeader>();
  private nextNumber = 1n;

  /**
   * Commits one transaction creating `outputs` in a block of its own, at `ar`, whose
   * transactions root proves it, and returns its cells.
   */
  public create(
    outputs: ReadonlyArray<{ cellOutput: ccc.CellOutputLike; outputData: ccc.HexLike }>,
    ar = BASE_AR,
  ): { cells: ccc.Cell[]; header: ccc.ClientBlockHeader } {
    // A distinct spent out point, so identical outputs still hash apart.
    const tx = ccc.Transaction.from({
      inputs: [
        { previousOutput: { txHash: byte32FromByte("f0"), index: this.nextNumber } },
      ],
      outputs: outputs.map(({ cellOutput }) => cellOutput),
      outputsData: outputs.map(({ outputData }) => outputData),
    });
    const txHash = tx.hash();
    const header = this.header(ar, ccc.hashCkb(txHash, WITNESSES_ROOT));
    this.transactions.set(txHash, tx);
    this.blocks.set(txHash, header);
    return {
      cells: tx.outputs.map((cellOutput, index) =>
        ccc.Cell.from({
          outPoint: { txHash, index },
          cellOutput,
          outputData: tx.outputsData[index] ?? "0x",
        }),
      ),
      header,
    };
  }

  /** A block header at the next number, its hash computed from its fields. */
  public header(
    ar = BASE_AR,
    transactionsRoot = byte32FromByte("ee"),
  ): ccc.ClientBlockHeader {
    const header = headerLike(this.nextNumber, {
      dao: { c: 0n, ar, s: 0n, u: 0n },
      transactionsRoot,
    });
    this.nextNumber += 1n;
    this.headers.set(header.number, header);
    return header;
  }

  /** The cell `outPoint` names, as its creating transaction holds it. */
  public cell(outPoint: ccc.OutPoint): ccc.Cell {
    const created = this.transactions.get(outPoint.txHash)?.getOutput(outPoint.index);
    if (created === undefined) {
      throw new Error(`No transaction creates ${outPoint.toHex()}`);
    }
    return ccc.Cell.from({
      outPoint,
      cellOutput: created.cellOutput,
      outputData: created.outputData,
    });
  }

  /**
   * The CKB an input brings: its capacity, plus a withdrawal request's DAO interest from its
   * deposit block to its request block.
   */
  public inputCkb(outPoint: ccc.OutPoint): bigint {
    const cell = this.cell(outPoint);
    const { type } = cell.cellOutput;
    if (type?.eq(DAO) !== true || cell.outputData === DAO_DEPOSIT_DATA) {
      return cell.cellOutput.capacity;
    }
    const deposit = this.headers.get(ccc.numFromBytes(cell.outputData));
    const request = this.blocks.get(outPoint.txHash);
    if (deposit === undefined || request === undefined) {
      throw new Error(`No headers value ${outPoint.toHex()}`);
    }
    return (
      cell.cellOutput.capacity + ccc.calcDaoProfit(cell.capacityFree, deposit, request)
    );
  }

  /** The hash of the deposit header a withdrawal request input names by its data. */
  public depositHeaderHash(cell: ccc.Cell): ccc.Hex | undefined {
    return this.headers.get(ccc.numFromBytes(cell.outputData))?.hash;
  }

  /**
   * A testnet client serving this chain: its headers, cells and transactions, a proof for
   * each committed one, a live tip whose parent is the state's, an empty index, the fee-rate
   * median given, and an accepting send. `sends` records every broadcast.
   */
  public client({
    sends = [],
    feeRateMedian = 1000n,
  }: { sends?: ccc.Hex[]; feeRateMedian?: bigint } = {}): ccc.Client {
    const results: Record<string, unknown> = {
      // Each block holds its one transaction, so the proof is the leaf alone.
      get_transaction_proof: {
        witnesses_root: WITNESSES_ROOT,
        proof: { indices: ["0x0"], lemmas: [] },
      },
      get_cells: { last_cursor: "0x", objects: [] },
      get_fee_rate_statistics: {
        mean: ccc.numToHex(feeRateMedian),
        median: ccc.numToHex(feeRateMedian),
      },
    };
    const client = ccc.ClientPublicTestnet.new({
      transport: {
        request: async (payload): Promise<ccc.JsonRpcResponse> => {
          await Promise.resolve();
          if (!(payload.method in results)) {
            throw new Error(`Unexpected JSON-RPC method: ${payload.method}`);
          }
          return { id: payload.id, jsonrpc: "2.0", result: results[payload.method] };
        },
      },
    });
    const fresh = headerLike(TIP.number + 1n, {
      epoch: TIP.epoch,
      parentHash: TIP.hash,
      dao: TIP.dao,
      timestamp: BigInt(Date.now()),
    });
    Object.assign(client, {
      getTipHeader: async (): Promise<ccc.ClientBlockHeader> => {
        await Promise.resolve();
        return fresh;
      },
      getHeaderByNumber: async (
        number: ccc.NumLike,
      ): ReturnType<ccc.Client["getHeaderByNumber"]> => {
        await Promise.resolve();
        const key = ccc.numFrom(number);
        return key === 0n ? genesisHeader("testnet") : this.headers.get(key);
      },
      getTransaction: async (
        txHash: ccc.HexLike,
      ): ReturnType<ccc.Client["getTransaction"]> => {
        await Promise.resolve();
        const tx = this.transactions.get(ccc.hexFrom(txHash));
        return tx === undefined
          ? undefined
          : ccc.ClientTransactionResponse.from({ transaction: tx, status: "committed" });
      },
      getCellWithHeader: async (
        outPointLike: ccc.OutPointLike,
      ): ReturnType<ccc.Client["getCellWithHeader"]> => {
        await Promise.resolve();
        const outPoint = ccc.OutPoint.from(outPointLike);
        const header = this.blocks.get(outPoint.txHash);
        return header === undefined ? undefined : { cell: this.cell(outPoint), header };
      },
      sendTransactionNoCache: async (tx: ccc.TransactionLike): Promise<ccc.Hex> => {
        await Promise.resolve();
        const txHash = ccc.Transaction.from(tx).hash();
        sends.push(txHash);
        return txHash;
      },
    });
    return client;
  }
}

/** The cells of the account `spec` describes, committed to `chain`, and its state. */
export function chainState(spec: AccountSpec, feeRate: ccc.Num): ChainState {
  const chain = new Chain();
  const plain = spec.plain.map(
    (capacity) =>
      chain.create([{ cellOutput: { capacity, lock: LOCK }, outputData: "0x" }]).cells,
  );
  const ickb = spec.ickb.map(({ udt, capacity }) => {
    const outputData = ccc.numLeToBytes(udt, 16);
    return chain.create([
      {
        cellOutput: sized({ capacity, lock: LOCK, type: ICKB_UDT }, outputData),
        outputData,
      },
    ]).cells;
  });
  const system: SystemState = {
    tip: TIP,
    feeRate,
    exchangeRatio: ratio,
    depositCapacity: ckbFromUdt(ICKB_DEPOSIT_CAP, ratio),
    orderBook: [],
    poolDeposits: spec.pool.map((udt) => poolDeposit(chain, udt)),
    lockUp: WALLET_LOCK_UP,
    apyPercent: 0,
  };
  const state = projectState(
    system,
    {
      capacityCells: plain.flat(),
      nativeUdtCells: ickb.flat(),
      receipts: spec.receipts.map((amount) => receipt(chain, amount)),
      withdrawalGroups: spec.withdrawals.map((withdrawal) =>
        readyWithdrawal(chain, withdrawal),
      ),
    },
    spec.orders.map((udt) => fulfilledOrder(chain, udt)),
    LOCK,
  );
  return { chain, state, internals: internalsOf(state) };
}

/** `cellOutput` with its capacity raised to what it occupies with `outputData`. */
function sized(cellOutput: ccc.CellOutputLike, outputData: ccc.HexLike): ccc.CellOutput {
  const output = ccc.CellOutput.from({ ...cellOutput, capacity: 0n });
  const occupied =
    BigInt(output.occupiedSize + ccc.bytesFrom(outputData).length) * ccc.One;
  return ccc.CellOutput.from({
    ...cellOutput,
    capacity: ccc.numMax(ccc.numFrom(cellOutput.capacity ?? 0n), occupied),
  });
}

function receipt(chain: Chain, depositAmount: bigint): ReceiptCell {
  const outputData = ccc.hexFrom(
    encodeReceiptData({ depositQuantity: 1n, depositAmount }),
  );
  const { cells, header } = chain.create([
    { cellOutput: sized({ lock: LOCK, type: ICKB_LOGIC }, outputData), outputData },
  ]);
  return receiptCell(only(cells), header);
}

function poolDeposit(chain: Chain, udtValue: bigint): DepositCell {
  const { cells, header } = chain.create([
    {
      cellOutput: {
        capacity: udtValue + ccc.fixedPointFrom(82),
        lock: ICKB_LOGIC,
        type: DAO,
      },
      outputData: DAO_DEPOSIT_DATA,
    },
  ]);
  const cell = only(cells);
  return {
    cell,
    header,
    // Ready under the wallet's rules: past the selection margin, inside its window.
    claimEpoch: TIP.epoch.add([1n, 0n, 1n]),
    ckbValue: cell.cellOutput.capacity,
    udtValue,
  };
}

function readyWithdrawal(
  chain: Chain,
  { capacity, interestBps }: { capacity: bigint; interestBps: bigint },
): WithdrawalGroup {
  const depositHeader = chain.header();
  const ownedData = ccc.hexFrom(ccc.numLeToBytes(depositHeader.number, 8));
  const ownerData = ccc.hexFrom(OwnerDataCodec.encode({ ownedDistance: -1n }));
  const { cells, header } = chain.create(
    [
      {
        cellOutput: sized({ capacity, lock: OWNED_OWNER, type: DAO }, ownedData),
        outputData: ownedData,
      },
      {
        cellOutput: sized({ lock: LOCK, type: OWNED_OWNER }, ownerData),
        outputData: ownerData,
      },
    ],
    BASE_AR + (BASE_AR * interestBps) / 10_000n,
  );
  const [owned, owner] = cells;
  if (owned === undefined || owner === undefined) {
    throw new Error("Expected a request and its owner");
  }
  return new WithdrawalGroup(
    {
      cell: owned,
      depositHeader,
      requestHeader: header,
      // Long before the tip's epoch: claimable now.
      claimEpoch: ccc.Epoch.from([1n, 0n, 1n]),
      isReady: true,
      ckbValue:
        owned.cellOutput.capacity +
        ccc.calcDaoProfit(owned.capacityFree, depositHeader, header),
    },
    owner,
  );
}

/** A CKB-to-iCKB order holding only iCKB: nothing left to match, so always collected. */
function fulfilledOrder(chain: Chain, udtValue: bigint): OrderGroup {
  const outputData = OrderData.from({
    udtValue,
    master: { type: "relative", value: { distance: 1n, padding: new Uint8Array(32) } },
    info: Info.create(true, ratio),
  }).toBytes();
  const masterOutput = sized({ lock: LOCK, type: ORDER }, "0x");
  const { cells, header } = chain.create([
    { cellOutput: sized({ lock: ORDER, type: ICKB_UDT }, outputData), outputData },
    { cellOutput: masterOutput, outputData: "0x" },
  ]);
  const [orderCell, master] = cells;
  const order =
    orderCell === undefined ? undefined : OrderCell.tryFrom(orderCell, header.number);
  if (order === undefined || master === undefined) {
    throw new Error("Expected an order and its master");
  }
  return new OrderGroup(master, order, order, header);
}

function only(cells: ccc.Cell[]): ccc.Cell {
  const [cell] = cells;
  if (cell === undefined || cells.length !== 1) {
    throw new Error("Expected one cell");
  }
  return cell;
}

/** A signer for `client` with the account's lock: completion prices the fee with it. */
export function signerFor(client: ccc.Client): ccc.Signer {
  return new ccc.SignerCkbScriptReadonly(client, LOCK);
}

// --- Arbitraries ---

/** CCC's default fee-rate ceiling, in shannons per kB. */
export const MAX_FEE_RATE = cccA.DEFAULT_MAX_FEE_RATE;

/**
 * Fee rates from CCC's minimum to its ceiling, biased to both ends, and past it up to
 * twenty times, where a caller's cap replaces that ceiling (sdk/docs/state_read.md).
 */
export const feeRateArb: fc.Arbitrary<bigint> = fc.oneof(
  { arbitrary: fc.bigInt({ min: 1000n, max: MAX_FEE_RATE }), weight: 2 },
  { arbitrary: fc.bigInt({ min: MAX_FEE_RATE - 1000n, max: MAX_FEE_RATE }), weight: 2 },
  { arbitrary: fc.constantFrom(1000n, MAX_FEE_RATE), weight: 1 },
  { arbitrary: fc.bigInt({ min: MAX_FEE_RATE, max: 20n * MAX_FEE_RATE }), weight: 2 },
);

const ckb = (min: number, max: number): fc.Arbitrary<bigint> =>
  fc.bigInt({ min: ccc.fixedPointFrom(min), max: ccc.fixedPointFrom(max) });

// The smallest plain cell, and one that alone funds more deposits than a transaction holds.
const plainArb = fc.oneof(
  ckb(61, 1000),
  ckb(1000, 3_000_000),
  fc.constantFrom(ccc.fixedPointFrom(61), ccc.fixedPointFrom(7_000_000)),
);
const ickbArb = fc.record({ udt: ckb(0, 2_000_000), capacity: ckb(0, 300) });
const receiptArb = ckb(1000, 200_000);
const withdrawalArb = fc.record({
  capacity: ckb(1082, 200_000),
  interestBps: fc.bigInt({ min: 0n, max: 500n }),
});
const orderArb = ckb(0, 100_000);

/** `share` copies of one entry, or one past it: generation stays cheap at hundreds. */
function fullShareArb<K extends keyof AccountSpec>(
  kind: K,
  item: fc.Arbitrary<AccountSpec[K][number]>,
  share: number,
): fc.Arbitrary<Partial<AccountSpec>> {
  return fc
    .tuple(item, fc.constantFrom(share, share + 1))
    .map(([value, count]) => ({ [kind]: Array.from({ length: count }, () => value) }));
}

/**
 * Accounts across every kind the next transaction collects, a few of each, and in a third
 * of them one kind at exactly its share of the inputs or one past it, the withdrawals at the
 * 256 deposit-header slots. One kind at a time keeps a run cheap.
 */
export const accountArb: fc.Arbitrary<AccountSpec> = fc
  .tuple(
    fc.record({
      plain: fc.array(plainArb, { minLength: 1, maxLength: 4 }),
      ickb: fc.array(ickbArb, { maxLength: 4 }),
      receipts: fc.array(receiptArb, { maxLength: 4 }),
      withdrawals: fc.array(withdrawalArb, { maxLength: 4 }),
      orders: fc.array(orderArb, { maxLength: 4 }),
      // Up to 40 ready deposits, so a withdrawal walk can reach past its 30 requests.
      pool: fc.oneof(
        { arbitrary: fc.array(ckb(1000, 120_000), { maxLength: 6 }), weight: 3 },
        {
          arbitrary: fc
            .tuple(ckb(1000, 5000), fc.integer({ min: 28, max: 40 }))
            .map(([udt, count]) => Array.from({ length: count }, () => udt)),
          weight: 1,
        },
      ),
    }),
    fc.oneof(
      { arbitrary: fc.constant({}), weight: 10 },
      fullShareArb("plain", plainArb, MAX_OFFERED_PLAIN_CELLS),
      fullShareArb("ickb", ickbArb, MAX_OFFERED_ICKB_CELLS),
      fullShareArb("receipts", receiptArb, MAX_OFFERED_RECEIPTS),
      fullShareArb("withdrawals", withdrawalArb, DAO_HEADER_INDEX_LIMIT),
      fullShareArb("orders", orderArb, MAX_COLLECTED_ORDERS),
    ),
  )
  .map(([few, full]) => ({ ...few, ...full }));

/** The iCKB an output carries: its xUDT amount, an order's too. */
export function outputUdt(cell: ccc.CellAny): bigint {
  return cell.cellOutput.type?.eq(ICKB_UDT) === true
    ? ccc.udtBalanceFrom(cell.outputData)
    : 0n;
}

/** Where an amount falls: one shannon around a Max, or a share of what is available. */
export type AmountPick = { near: -1n | 0n | 1n } | { per: bigint };

/** Picks biased to the Max and one shannon either side of it. */
export const amountPickArb: fc.Arbitrary<AmountPick> = fc.oneof(
  { arbitrary: fc.constantFrom(-1n, 0n, 1n).map((near) => ({ near })), weight: 3 },
  {
    arbitrary: fc.bigInt({ min: 0n, max: 1_000_000n }).map((per) => ({ per })),
    weight: 2,
  },
);

/** The amount `pick` names against the Max of `direction`, within what is available. */
export function pickAmount(
  pick: AmountPick,
  state: State,
  direction: ConversionDirection,
): bigint {
  const toIckb = direction === "ckb-to-ickb";
  const max = toIckb ? state.ckbConvertible : state.ickbConvertible;
  const available = toIckb
    ? state.ckbNative + state.ckbCollectable
    : state.ickbNative + state.ickbCollectable;
  const amount = "near" in pick ? max + pick.near : (available * pick.per) / 1_000_000n;
  return ccc.numMin(ccc.numMax(amount, 0n), available);
}
