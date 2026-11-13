import { ccc } from "@ckb-ccc/core";
import { ORDER } from "./constants.ts";
import type { ConversionDirection } from "./conversion/types.ts";
import { decodeReceiptData, depositedCkb, isReceipt } from "./logic.ts";
import { mintOrderOf } from "./order/order.ts";
import { depositBlockNumberOf, isOwned, isOwner, OwnerCell } from "./owned_owner.ts";
import { ickbValue } from "./udt.ts";
import { signerAccountLocks } from "./utils/signer.ts";
import { headerByNumber, headersByNumber } from "./utils/utils.ts";
import { cacheFirstTransaction, verifiedClient } from "./utils/verified_client.ts";

/** One conversion of the account: one transaction, newest first. */
export interface HistoryEntry {
  txHash: ccc.Hex;
  /** The block's timestamp, in unix milliseconds. */
  timestamp: bigint;
  direction: ConversionDirection;
  /** What the account put in, in the source unit: CKB in shannons, or iCKB. */
  amount: bigint;
}

/** One index record: a transaction, its place in the chain, and the cells it matched. */
type IndexRecord = ccc.ClientFindTransactionsGroupedResponse["transactions"][number];

/**
 * The account's conversions, newest first, read lazily: a `for await` that breaks stops
 * the reads. Display only: the index records are a node's claim (sdk/docs/history.md).
 *
 * @remarks Every user conversion mints an order, so one scan per account lock, of the
 * transactions that touched an order master at that lock, finds them all. The streams are
 * merged by block and index, a transaction two locks share kept once. A transaction that
 * only spent masters, a collection or a melt, is skipped unread, and the amounts come from
 * the outputs at the account's locks alone.
 */
export async function* readHistory(signer: ccc.Signer): AsyncGenerator<HistoryEntry> {
  const locks = await signerAccountLocks(signer);
  const client = verifiedClient(signer.client);
  const streams = locks.map((lock) =>
    withOutputs(
      client.findTransactions(
        {
          script: lock,
          scriptType: "lock",
          scriptSearchMode: "exact",
          filter: { script: ORDER },
          groupByTransaction: true,
        },
        "desc",
      ),
    ),
  );
  for await (const { txHash, blockNumber } of newestFirst(streams)) {
    const [response, header] = await Promise.all([
      cacheFirstTransaction(client, txHash),
      headerByNumber(client, blockNumber),
    ]);
    if (response === undefined) {
      throw new Error(`Transaction ${txHash} is indexed but not found`);
    }
    const conversion = conversionOf(response.transaction, locks, blockNumber);
    if (conversion !== undefined) {
      const { direction, amount, requests } = conversion;
      yield {
        txHash,
        timestamp: header.timestamp,
        direction,
        amount: amount + (await requestedIckb(client, requests)),
      };
    }
  }
}

/**
 * The records that matched an output: one whose cells are all inputs only spent masters at
 * that lock, a collection or a melt. Dropped per lock, before the merge keeps one record
 * of a transaction two locks share, so a melt at one lock cannot hide a mint at the other.
 */
async function* withOutputs(
  records: AsyncGenerator<IndexRecord>,
): AsyncGenerator<IndexRecord> {
  for await (const record of records) {
    if (record.cells.some(({ isInput }) => !isInput)) {
      yield record;
    }
  }
}

/**
 * Merges streams that each run newest first into one, a record two streams share kept
 * once. It asks a stream for its next record only once its head is consumed.
 */
async function* newestFirst(
  streams: ReadonlyArray<AsyncGenerator<IndexRecord>>,
): AsyncGenerator<IndexRecord> {
  const read = async (
    stream: AsyncGenerator<IndexRecord>,
  ): Promise<IndexRecord | undefined> => {
    const result = await stream.next();
    // A finished generator's value is undefined, so the mutant returning it is the same.
    // Stryker disable next-line ConditionalExpression: see above.
    return result.done === true ? undefined : result.value;
  };
  const heads = await Promise.all(
    streams.map(async (stream) => ({ stream, record: await read(stream) })),
  );
  let last: ccc.Hex | undefined;
  for (;;) {
    const newest = heads.reduce<(typeof heads)[number] | undefined>(
      (best, head) =>
        head.record !== undefined &&
        (best?.record === undefined || isNewer(head.record, best.record))
          ? head
          : best,
      undefined,
    );
    if (newest?.record === undefined) {
      return;
    }
    // Records sort by block and index, so a transaction two streams share comes twice in a row.
    if (newest.record.txHash !== last) {
      last = newest.record.txHash;
      yield newest.record;
    }
    newest.record = await read(newest.stream);
  }
}

function isNewer(left: IndexRecord, right: IndexRecord): boolean {
  return (
    left.blockNumber > right.blockNumber ||
    // An equal block and index is the same transaction, kept once whichever stream leads.
    // Stryker disable next-line EqualityOperator: see above.
    (left.blockNumber === right.blockNumber && left.txIndex > right.txIndex)
  );
}

/**
 * The conversion the transaction made at the account's locks, a foreign output never
 * counted: its direction and the amount its receipts and order took, beside the withdrawal
 * requests, whose iCKB needs their deposit headers. None when it made nothing there or
 * parts of both directions, a dual-ratio order included: no conversion the SDK builds.
 */
function conversionOf(
  transaction: ccc.Transaction,
  locks: readonly ccc.Script[],
  blockNumber: ccc.Num,
): { direction: ConversionDirection; amount: bigint; requests: ccc.Cell[] } | undefined {
  const txHash = transaction.hash();
  const outputs = [...transaction.outputCells].map(({ cellOutput, outputData }, index) =>
    ccc.Cell.from({ outPoint: { txHash, index }, cellOutput, outputData }),
  );
  const parts = outputs
    .filter((cell) => locks.some((lock) => cell.cellOutput.lock.eq(lock)))
    .flatMap((cell) => partsOf(cell, outputs, transaction, blockNumber));
  const [direction, ...others] = new Set(parts.map((part) => part.direction));
  if (direction === undefined || others.length > 0) {
    return undefined;
  }
  return {
    direction,
    amount: parts.reduce((sum, part) => sum + part.amount, 0n),
    requests: parts.flatMap((part) => part.request ?? []),
  };
}

/**
 * What one output at the account made: a receipt's deposits, a withdrawal request its owner
 * marker points to, valued later, or a minted order, one part per side it offers.
 */
function partsOf(
  cell: ccc.Cell,
  outputs: readonly ccc.Cell[],
  transaction: ccc.Transaction,
  blockNumber: ccc.Num,
): Array<{ direction: ConversionDirection; amount: bigint; request?: ccc.Cell }> {
  if (isReceipt(cell)) {
    return [
      {
        direction: "ckb-to-ickb",
        amount: depositedCkb(decodeReceiptData(cell.outputData)),
      },
    ];
  }
  if (isOwner(cell)) {
    const request = outputs[Number(new OwnerCell(cell).getOwned().index)];
    return request !== undefined && isOwned(request)
      ? [{ direction: "ickb-to-ckb", amount: 0n, request }]
      : [];
  }
  // Only a master has a mint naming it, so any other cell finds none.
  const mint = mintOrderOf(transaction, cell.outPoint, blockNumber);
  if (mint === undefined) {
    return [];
  }
  const { info } = mint.data;
  return [
    ...(info.isCkb2Udt()
      ? [{ direction: "ckb-to-ickb" as const, amount: mint.ckbUnoccupied }]
      : []),
    ...(info.isUdt2Ckb()
      ? [{ direction: "ickb-to-ckb" as const, amount: mint.udtValue }]
      : []),
  ];
}

/**
 * The iCKB the withdrawal requests took: each request's free capacity valued at its deposit
 * header, as the pool deposit it withdrew was. The request records the deposit's block;
 * each block's header is read once.
 */
async function requestedIckb(
  client: ccc.Client,
  requests: readonly ccc.Cell[],
): Promise<bigint> {
  const headers = await headersByNumber(client, requests.map(depositBlockNumberOf));
  let ickb = 0n;
  for (const request of requests) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- every request's deposit block was read above.
    ickb += ickbValue(request.capacityFree, headers.get(depositBlockNumberOf(request))!);
  }
  return ickb;
}
