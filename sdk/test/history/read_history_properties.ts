/**
 * Property layer over readHistory's merge of the per-lock index streams.
 *
 * For any transactions touching any subset of the account's locks, each lock's index record
 * matching an input, an output or both, the history is the transactions with an output at
 * some lock, newest first and each once, however the signer lists the locks and however
 * the node's pages and reads resolve in time.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run, for example
 * `VITEST_FC_SEED=42 pnpm vitest run sdk`.
 */
import { ccc } from "@ckb-ccc/core";
import {
  committedTransactionResponse,
  script,
  StubClient,
  type StubTransactionRecord,
} from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ICKB_LOGIC } from "../../src/constants.ts";
import { readHistory, type HistoryEntry } from "../../src/history.ts";
import { encodeReceiptData } from "../../src/logic.ts";
import { DEPOSIT_USED_CAPACITY } from "../../src/udt.ts";
import { hash, headerLike } from "../transaction/base/support/sdk_core_support.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 150,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const USER = script("11");
const LOCKS = [USER, script("12"), script("13")];

/** What a lock's index record of a transaction matched; absent, no record at that lock. */
type Match = "input" | "output" | "both";

// Input-only records weigh as much as outputs: a melt at one lock beside a mint at another
// is the case a merge that filters after deduplicating gets wrong.
const matchArb = fc.oneof(
  { arbitrary: fc.constant(undefined), weight: 2 },
  { arbitrary: fc.constant<Match>("input"), weight: 2 },
  { arbitrary: fc.constant<Match>("output"), weight: 2 },
  { arbitrary: fc.constant<Match>("both"), weight: 1 },
);

/**
 * Transactions at distinct places in few blocks, so streams often share a block, and two
 * locks' records of one transaction, at one place, often lead their streams together.
 */
const txsArb = fc.uniqueArray(
  fc.record({
    blockNumber: fc.bigInt({ min: 1n, max: 4n }),
    txIndex: fc.bigInt({ min: 0n, max: 2n }),
    matches: fc.array(matchArb, { minLength: LOCKS.length, maxLength: LOCKS.length }),
  }),
  {
    maxLength: 7,
    selector: ({ blockNumber, txIndex }) =>
      `${blockNumber.toString()}:${txIndex.toString()}`,
  },
);

/** A body with a one-deposit receipt at the account, its amount telling transactions apart. */
function body(index: number): ccc.Transaction {
  const tx = ccc.Transaction.from({
    inputs: [
      { previousOutput: { txHash: hash((0x80 + index).toString(16)), index: 0n } },
    ],
  });
  tx.addOutput(
    { capacity: ccc.fixedPointFrom(200), lock: USER, type: ICKB_LOGIC },
    encodeReceiptData({ depositQuantity: 1n, depositAmount: BigInt(index + 1) }),
  );
  return tx;
}

/** The index record at a lock: the inputs it matched, then the outputs. */
function cellsOf(match: Match): StubTransactionRecord["cells"] {
  return [
    ...(match === "output" ? [] : [{ isInput: true, cellIndex: 0n }]),
    ...(match === "input" ? [] : [{ isInput: false, cellIndex: 0n }]),
  ];
}

/** Index order: newest block first, a block's transactions by descending index. */
const newestFirst = (
  left: { blockNumber: bigint; txIndex: bigint },
  right: { blockNumber: bigint; txIndex: bigint },
): number =>
  Number(
    left.blockNumber === right.blockNumber
      ? right.txIndex - left.txIndex
      : right.blockNumber - left.blockNumber,
  );

async function entriesOf(signer: ccc.Signer): Promise<HistoryEntry[]> {
  const read: HistoryEntry[] = [];
  for await (const entry of readHistory(signer)) {
    read.push(entry);
  }
  return read;
}

describe("readHistory properties", () => {
  it("lists each transaction with an output at the account once, newest first, whatever the lock order and timing", async () => {
    await fc.assert(
      fc.asyncProperty(
        txsArb,
        // Every lock, in any order: the order the signer lists them is the order streams lead.
        fc.shuffledSubarray(LOCKS, { minLength: LOCKS.length }),
        fc.scheduler(),
        async (generated, signerLocks, s) => {
          const txs = generated.map((tx, index) => ({ ...tx, index, body: body(index) }));
          const streams = new Map(
            LOCKS.map((lock, at) => [
              lock.toHex(),
              txs
                .flatMap(({ blockNumber, txIndex, matches, body: tx }) => {
                  const match = matches[at];
                  return match === undefined
                    ? []
                    : [
                        {
                          txHash: tx.hash(),
                          blockNumber,
                          txIndex,
                          cells: cellsOf(match),
                        },
                      ];
                })
                .toSorted(newestFirst),
            ]),
          );
          const client = new StubClient({
            transactions: (key): readonly StubTransactionRecord[] =>
              streams.get(
                ccc.Script.from({
                  codeHash: key.script.code_hash,
                  hashType: key.script.hash_type,
                  args: key.script.args,
                }).toHex(),
              ) ?? [],
            getTransaction: async (txHash): ReturnType<ccc.Client["getTransaction"]> => {
              const found = txs.find(({ body: tx }) => tx.hash() === ccc.hexFrom(txHash));
              return s.schedule(
                Promise.resolve(
                  found === undefined
                    ? undefined
                    : committedTransactionResponse(found.body),
                ),
              );
            },
            getHeaderByNumber: async (
              number,
            ): ReturnType<ccc.Client["getHeaderByNumber"]> =>
              s.schedule(
                Promise.resolve(
                  headerLike(ccc.numFrom(number), {
                    timestamp: 1000n * ccc.numFrom(number),
                  }),
                ),
              ),
          });
          // CCC assigns the page reader in its constructor, so it is wrapped on the instance;
          // Object.assign, since TypeScript cannot match one lambda to its overloads.
          const paged = client.findTransactionsPaged.bind(client);
          Object.assign(client, {
            findTransactionsPaged: async (
              ...args: Parameters<typeof paged>
            ): ReturnType<typeof paged> => s.schedule(paged(...args)),
          });

          const entries = await s.waitFor(
            entriesOf(new ccc.SignerCkbScriptReadonly(client, signerLocks)),
          );

          expect(entries).toEqual(
            txs
              .filter(({ matches }) =>
                matches.some((match) => match === "output" || match === "both"),
              )
              .toSorted(newestFirst)
              .map(({ blockNumber, index, body: tx }): HistoryEntry => ({
                txHash: tx.hash(),
                createdAt: new Date(Number(1000n * blockNumber)),
                direction: "ckb-to-ickb",
                amount: BigInt(index + 1) + DEPOSIT_USED_CAPACITY,
              })),
          );
        },
      ),
    );
  });
});
