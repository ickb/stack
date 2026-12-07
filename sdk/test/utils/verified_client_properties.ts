/**
 * Property layer over the verified client: for any valid transaction body or header, a node
 * or cache answer that differs from it in any hashed field, by as little as one bit, or that
 * stands under another real object's hash, is refused, never handed out; the valid answer
 * is handed out unchanged.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run, for example
 * `VITEST_FC_SEED=42 pnpm vitest run sdk`.
 */
import { ccc } from "@ckb-ccc/core";
import { committedTransactionResponse, script, StubClient } from "@ickb/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cacheFirstTransaction,
  headerHash,
  verifiedClient,
} from "../../src/utils/verified_client.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
fc.configureGlobal({
  numRuns: 100,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
});

const ZERO32: ccc.Hex = `0x${"00".repeat(32)}`;

/** Bytes as hex, empty as often as not: empty data and args are the edge a codec misses. */
const bytesArb = fc
  .oneof(fc.constant(new Uint8Array()), fc.uint8Array({ minLength: 1, maxLength: 40 }))
  .map((bytes) => ccc.hexFrom(bytes));
const byte32Arb = fc
  .oneof(
    { arbitrary: fc.constant(new Uint8Array(32)), weight: 1 },
    { arbitrary: fc.uint8Array({ minLength: 32, maxLength: 32 }), weight: 4 },
  )
  .map((bytes) => ccc.hexFrom(bytes));
const uintArb = (bits: bigint): fc.Arbitrary<bigint> =>
  fc.oneof(fc.constant(0n), fc.bigInt({ min: 0n, max: (1n << bits) - 1n }));

const HASH_TYPES: readonly ccc.HashType[] = ["type", "data", "data1", "data2"];
const DEP_TYPES: readonly ccc.DepType[] = ["code", "depGroup"];

const scriptArb = fc.record({
  codeHash: byte32Arb,
  hashType: fc.constantFrom(...HASH_TYPES),
  args: bytesArb,
});
const outPointArb = fc.record({ txHash: byte32Arb, index: uintArb(32n) });
/** A since CCC parses: the relative flag, one of the three metrics, a 56-bit value. */
const sinceArb = fc
  .tuple(fc.boolean(), fc.integer({ min: 0, max: 2 }), uintArb(56n))
  .map(
    ([relative, metric, value]) =>
      (relative ? 1n << 63n : 0n) | (BigInt(metric) << 61n) | value,
  );

/** A transaction as plain fields an edit can reach; witnesses ride along unhashed. */
const txArb = fc.record({
  version: uintArb(32n),
  cellDeps: fc.array(
    fc.record({ outPoint: outPointArb, depType: fc.constantFrom(...DEP_TYPES) }),
    { maxLength: 2 },
  ),
  headerDeps: fc.array(byte32Arb, { maxLength: 2 }),
  inputs: fc.array(fc.record({ previousOutput: outPointArb, since: sinceArb }), {
    maxLength: 2,
  }),
  outputs: fc.array(
    fc.record(
      {
        // CCC raises a capacity below the cell's occupied size to it, which would undo an
        // edit; 2^36 shannons exceed any cell here.
        capacity: fc.oneof(
          fc.constant(1n << 36n),
          fc.bigInt({ min: 1n << 36n, max: (1n << 64n) - 1n }),
        ),
        lock: scriptArb,
        type: scriptArb,
      },
      { requiredKeys: ["capacity", "lock"] },
    ),
    { minLength: 1, maxLength: 3 },
  ),
  outputsData: fc.array(bytesArb, { minLength: 3, maxLength: 3 }),
  witnesses: fc.array(bytesArb, { maxLength: 2 }),
});
type PlainTx = typeof txArb extends fc.Arbitrary<infer T> ? T : never;
type PlainOutput = PlainTx["outputs"][number];

function toTx(plain: PlainTx): ccc.Transaction {
  return ccc.Transaction.from({
    ...plain,
    outputsData: plain.outputsData.slice(0, plain.outputs.length),
  });
}

/** `hex` with one bit flipped, `bit` wrapped into its length. */
function flip(hex: ccc.Hex, bit: number): ccc.Hex {
  const bytes = ccc.bytesFrom(hex);
  const at = Math.floor(bit / 8) % bytes.length;
  bytes[at] = (bytes[at] ?? 0) ^ (1 << (bit % 8));
  return ccc.hexFrom(bytes);
}

const flipNum = (value: bigint, bit: number, bits: number): bigint =>
  value ^ (1n << BigInt(bit % bits));
/** Variable-length bytes one byte longer, and when not empty one bit off or a byte shorter. */
const bytesEdits = (hex: ccc.Hex, bit: number): ccc.Hex[] => [
  `${hex}00`,
  ...(hex === "0x"
    ? []
    : [flip(hex, bit), ccc.hexFrom(ccc.bytesFrom(hex).subarray(0, -1))]),
];
const next = <T>(values: readonly T[], value: T): T =>
  values[(values.indexOf(value) + 1) % values.length] ?? value;
const replaced = <T>(list: readonly T[], at: number, item: T): T[] =>
  list.map((old, index) => (index === at ? item : old));
const without = <T>(list: readonly T[], at: number): T[] =>
  list.filter((_, index) => index !== at);

/** Every one-step change to an output and its data: a bit, a byte, the type script. */
function outputEdits(
  output: PlainOutput,
  data: ccc.Hex,
  bit: number,
): Array<[PlainOutput, ccc.Hex]> {
  const { lock, type, ...untyped } = output;
  const locks = [
    { ...lock, codeHash: flip(lock.codeHash, bit) },
    { ...lock, hashType: next(HASH_TYPES, lock.hashType) },
    ...bytesEdits(lock.args, bit).map((args) => ({ ...lock, args })),
  ];
  const datas = bytesEdits(data, bit);
  return [
    [{ ...output, capacity: flipNum(output.capacity, bit, 64) }, data],
    [type === undefined ? { ...output, type: lock } : { ...untyped, lock }, data],
    ...locks.map((edited): [PlainOutput, ccc.Hex] => [{ ...output, lock: edited }, data]),
    ...datas.map((edited): [PlainOutput, ccc.Hex] => [output, edited]),
  ];
}

/**
 * Every one-step change to a hashed field of `tx`, each a single bit, byte or element: the
 * body a node or cache could answer in place of the real one. Witnesses are left out, as
 * the transaction hash does not cover them.
 */
function editsOf(tx: PlainTx, bit: number): PlainTx[] {
  const { cellDeps, headerDeps, inputs, outputs, outputsData } = tx;
  return [
    { ...tx, version: flipNum(tx.version, bit, 32) },
    { ...tx, headerDeps: [...headerDeps, ZERO32] },
    {
      ...tx,
      outputs: [
        ...outputs,
        { capacity: 0n, lock: { codeHash: ZERO32, hashType: "type", args: "0x" } },
      ],
      outputsData: [...outputsData.slice(0, outputs.length), "0x"],
    },
    ...cellDeps.flatMap((dep, at) => [
      ...[
        { ...dep, outPoint: { ...dep.outPoint, txHash: flip(dep.outPoint.txHash, bit) } },
        {
          ...dep,
          outPoint: { ...dep.outPoint, index: flipNum(dep.outPoint.index, bit, 32) },
        },
        { ...dep, depType: next(DEP_TYPES, dep.depType) },
      ].map((edited) => ({ ...tx, cellDeps: replaced(cellDeps, at, edited) })),
      { ...tx, cellDeps: without(cellDeps, at) },
    ]),
    ...headerDeps.flatMap((dep, at) => [
      { ...tx, headerDeps: replaced(headerDeps, at, flip(dep, bit)) },
      { ...tx, headerDeps: without(headerDeps, at) },
    ]),
    ...inputs.flatMap(({ previousOutput, since }, at) => [
      ...[
        {
          previousOutput: { ...previousOutput, txHash: flip(previousOutput.txHash, bit) },
          since,
        },
        {
          previousOutput: {
            ...previousOutput,
            index: flipNum(previousOutput.index, bit, 32),
          },
          since,
        },
        // The value's bits, then the relative flag: the bits a parsed since may vary in.
        { previousOutput, since: flipNum(since, bit, 56) },
        { previousOutput, since: since ^ (1n << 63n) },
      ].map((edited) => ({ ...tx, inputs: replaced(inputs, at, edited) })),
      { ...tx, inputs: without(inputs, at) },
    ]),
    ...outputs.flatMap((output, at) => [
      ...outputEdits(output, outputsData[at] ?? "0x", bit).map(([edited, data]) => ({
        ...tx,
        outputs: replaced(outputs, at, edited),
        outputsData: replaced(outputsData, at, data),
      })),
      { ...tx, outputs: without(outputs, at), outputsData: without(outputsData, at) },
    ]),
  ];
}

/** A body and a lie about it: the same body edited once, under the real hash. */
const editedArb = fc.tuple(txArb, fc.nat()).chain(([plain, bit]) =>
  fc.constantFrom(...editsOf(plain, bit)).map((edited) => ({
    asked: toTx(plain).hash(),
    answered: toTx(edited),
  })),
);

/**
 * A body and a lie about it: the real body under another real object's hash, one it names
 * (an input's, a dependency's), another body's, or its own one bit off.
 */
const swappedArb = fc.tuple(txArb, txArb, fc.nat()).chain(([plain, other, bit]) => {
  const real = toTx(plain);
  return fc
    .constantFrom(
      toTx(other).hash(),
      flip(real.hash(), bit),
      ...plain.inputs.map(({ previousOutput }) => previousOutput.txHash),
      ...plain.cellDeps.map(({ outPoint }) => outPoint.txHash),
      ...plain.headerDeps,
    )
    .map((asked) => ({ asked, answered: real }));
});

/** A cache that files one body under any hash asked for, unlike CCC's own. */
class MisfilingCache extends ccc.ClientCacheMemory {
  private readonly body: ccc.Transaction;

  constructor(body: ccc.Transaction) {
    super();
    this.body = body;
  }

  public override async getTransactionResponse(): Promise<ccc.ClientTransactionResponse> {
    await Promise.resolve();
    return committedTransactionResponse(this.body);
  }
}

/** Every body read the wrapper serves, from a node answering `body`, then from a cache. */
function bodyReads(
  asked: ccc.Hex,
  body: ccc.Transaction,
): {
  node: Promise<ccc.ClientTransactionResponse | undefined>;
  nodeCell: Promise<ccc.Cell | undefined>;
  cache: Promise<ccc.ClientTransactionResponse | undefined>;
  cacheCell: Promise<ccc.Cell | undefined>;
} {
  const node = (): ccc.Client =>
    verifiedClient(
      new StubClient({
        getTransaction: async (): Promise<ccc.ClientTransactionResponse> => {
          await Promise.resolve();
          return committedTransactionResponse(body);
        },
      }),
    );
  const cached = (): ccc.Client =>
    verifiedClient(new StubClient({ cache: new MisfilingCache(body) }));
  return {
    node: node().getTransaction(asked),
    nodeCell: node().getCell({ txHash: asked, index: 0n }),
    cache: cacheFirstTransaction(cached(), asked),
    cacheCell: cached().getCell({ txHash: asked, index: 0n }),
  };
}

describe("verifiedClient body properties", () => {
  it("hands out a valid body and its first cell by hash, from the node and the cache", async () => {
    await fc.assert(
      fc.asyncProperty(txArb, async (plain) => {
        const real = toTx(plain);
        const reads = bodyReads(real.hash(), real);
        for (const response of [await reads.node, await reads.cache]) {
          expect(response?.transaction.hash()).toBe(real.hash());
        }
        for (const cell of [await reads.nodeCell, await reads.cacheCell]) {
          expect(cell?.cellOutput).toEqual(real.outputs[0]);
          expect(cell?.outputData).toBe(real.outputsData[0]);
        }
      }),
    );
  });

  it("refuses a body with any hashed field changed, under the real hash", async () => {
    await fc.assert(
      fc.asyncProperty(editedArb, async ({ asked, answered }) => {
        for (const read of Object.values(bodyReads(asked, answered))) {
          await expect(read).rejects.toThrow("was answered with a body of another hash");
        }
      }),
    );
  });

  it("refuses a real body under another real object's hash", async () => {
    await fc.assert(
      fc.asyncProperty(swappedArb, async ({ asked, answered }) => {
        fc.pre(asked !== answered.hash());
        for (const read of Object.values(bodyReads(asked, answered))) {
          await expect(read).rejects.toThrow("was answered with a body of another hash");
        }
      }),
    );
  });
});

/** A header's fields; its hash is computed from them, as the chain computes it. */
const headerFieldsArb = fc.record({
  version: uintArb(32n),
  compactTarget: uintArb(32n),
  timestamp: uintArb(64n),
  number: uintArb(64n),
  epoch: fc
    .tuple(uintArb(24n), fc.integer({ min: 1, max: 0xffff }), fc.nat(0xffff))
    .map(([integer, denominator, numerator]) =>
      ccc.Epoch.from([integer, BigInt(numerator % denominator), BigInt(denominator)]),
    ),
  parentHash: byte32Arb,
  transactionsRoot: byte32Arb,
  proposalsHash: byte32Arb,
  extraHash: byte32Arb,
  dao: fc.record({ c: uintArb(64n), ar: uintArb(64n), s: uintArb(64n), u: uintArb(64n) }),
  nonce: uintArb(128n),
});
type HeaderFields = typeof headerFieldsArb extends fc.Arbitrary<infer T> ? T : never;

/** The header of `fields` under `hash`, by default the one its fields hash to. */
function header(fields: HeaderFields, hash?: ccc.Hex): ccc.ClientBlockHeader {
  // headerHash is the code under test's own encoder; the example suite pins it to real
  // testnet headers, so a valid header here is one the chain would hash the same.
  const computed = headerHash(ccc.ClientBlockHeader.from({ ...fields, hash: ZERO32 }));
  return ccc.ClientBlockHeader.from({ ...fields, hash: hash ?? computed });
}

/**
 * Every one-bit change to a header's hashed fields, or to its hash, the hash of another
 * real header among them: the header a node could answer in place of the real one.
 */
function headerEditsOf(
  fields: HeaderFields,
  bit: number,
  other: ccc.ClientBlockHeader,
): ccc.ClientBlockHeader[] {
  const { hash } = header(fields);
  const { dao } = fields;
  return [
    ...[
      { ...fields, version: flipNum(fields.version, bit, 32) },
      { ...fields, compactTarget: flipNum(fields.compactTarget, bit, 32) },
      { ...fields, timestamp: flipNum(fields.timestamp, bit, 64) },
      { ...fields, number: flipNum(fields.number, bit, 64) },
      { ...fields, epoch: ccc.Epoch.fromNum(flipNum(fields.epoch.toNum(), bit, 56)) },
      { ...fields, parentHash: flip(fields.parentHash, bit) },
      { ...fields, transactionsRoot: flip(fields.transactionsRoot, bit) },
      { ...fields, proposalsHash: flip(fields.proposalsHash, bit) },
      { ...fields, extraHash: flip(fields.extraHash, bit) },
      { ...fields, dao: { ...dao, c: flipNum(dao.c, bit, 64) } },
      { ...fields, dao: { ...dao, ar: flipNum(dao.ar, bit, 64) } },
      { ...fields, dao: { ...dao, s: flipNum(dao.s, bit, 64) } },
      { ...fields, dao: { ...dao, u: flipNum(dao.u, bit, 64) } },
      { ...fields, nonce: flipNum(fields.nonce, bit, 128) },
    ].map((edited) => header(edited, hash)),
    header(fields, flip(hash, bit)),
    header(fields, other.hash),
  ];
}

/** A valid header's number and that header edited once: its fields, or its hash. */
const editedHeaderArb = fc
  .tuple(headerFieldsArb, headerFieldsArb, fc.nat())
  .chain(([fields, otherFields, bit]) =>
    fc
      .constantFrom(...headerEditsOf(fields, bit, header(otherFields)))
      .map((answered) => ({ number: fields.number, answered })),
  );

/** Every header read the wrapper checks, from a node answering `answer` for any block. */
function headerReads(
  answer: ccc.ClientBlockHeader,
  number: ccc.Num,
): Record<"tip" | "byNumber" | "withCell", Promise<ccc.ClientBlockHeader | undefined>> {
  const cell = ccc.Cell.from({
    outPoint: { txHash: `0x${"11".repeat(32)}`, index: 0n },
    cellOutput: { capacity: 0n, lock: script("22") },
    outputData: "0x",
  });
  const answering = async (): Promise<ccc.ClientBlockHeader> => {
    await Promise.resolve();
    return answer;
  };
  const client = (): ccc.Client =>
    verifiedClient(
      new StubClient({
        getTipHeader: answering,
        getHeaderByNumber: answering,
        getCellWithHeader: async (): ReturnType<ccc.Client["getCellWithHeader"]> => ({
          cell,
          header: await answering(),
        }),
      }),
    );
  const withCell = async (): Promise<ccc.ClientBlockHeader | undefined> =>
    (await client().getCellWithHeader(cell.outPoint))?.header;
  return {
    tip: client().getTipHeader(),
    byNumber: client().getHeaderByNumber(number),
    withCell: withCell(),
  };
}

describe("verifiedClient header properties", () => {
  it("hands out a valid header from every read", async () => {
    await fc.assert(
      fc.asyncProperty(headerFieldsArb, async (fields) => {
        const real = header(fields);
        for (const read of Object.values(headerReads(real, real.number))) {
          await expect(read).resolves.toBe(real);
        }
      }),
    );
  });

  it("refuses a header with any hashed field or its hash changed, on every read", async () => {
    await fc.assert(
      fc.asyncProperty(editedHeaderArb, async ({ number, answered }) => {
        for (const read of Object.values(headerReads(answered, number))) {
          await expect(read).rejects.toThrow(/^Header 0x/u);
        }
      }),
    );
  });

  it("refuses a valid header of another block for a number", async () => {
    await fc.assert(
      fc.asyncProperty(headerFieldsArb, uintArb(64n), async (fields, number) => {
        fc.pre(number !== fields.number);
        await expect(headerReads(header(fields), number).byNumber).rejects.toThrow(
          `answers for block ${number.toString()}`,
        );
      }),
    );
  });
});
