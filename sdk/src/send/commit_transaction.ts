import { ccc } from "@ckb-ccc/core";
import { spendsPending } from "../build.ts";
import { assertFresh, type BroadcastDeadline } from "../dao.ts";
import { broadcastBeforeOf } from "../internal.ts";
import { jsonRpcRequestor } from "../utils/utils.ts";
import { verifiedClient } from "../utils/verified_client.ts";

/** The least time between two steps after `sent`, in milliseconds. */
const STEP_INTERVAL_MS = 10_000;

/**
 * One step of a commit. `committed` and every `ok: false` step are last.
 *
 * @remarks `txHash` is the signed transaction, or the prepared one on `not-signed` and
 * `inputs-pending`.
 * `sent`: the first step after signing, once; a `cause` says the first broadcast got no
 * clear answer or was refused. `pending`: neither committed nor rejected yet; a `cause` is
 * the read or broadcast that failed during this step. `committed`: at depth zero.
 * `inputs-pending`: a send not yet settled spends an input; nothing was signed or sent,
 * build again once it settles.
 * `not-signed`: the signer refused or failed to sign, its rejection the `cause`.
 * `expired`: the tip reached the broadcast deadline first; nothing was sent. `abandoned`:
 * no node answer ever acknowledged the transaction and the tip reached the deadline, so it
 * isn't broadcast again; `cause` is the last broadcast failure. `rejected`: the node
 * rejected it, a CCC client error of its recorded reason the `cause`, or refused its last broadcast and still
 * doesn't know it, that refusal the `cause`.
 */
export type CommitStep = { txHash: ccc.Hex; cause?: Error } & (
  | { ok: true; status: "sent" | "pending" | "committed" }
  | {
      ok: false;
      reason: "inputs-pending" | "not-signed" | "expired" | "abandoned" | "rejected";
    }
);

/**
 * Verifies the inputs against the chain, signs locally, broadcasts without CCC's cache
 * wrapper, then watches the transaction until it commits or fails, one step per `next()`.
 *
 * @remarks Pass the whole build result, or a spread copy: it carries, out of an app's sight,
 * the deadline its withdrawal requests must be broadcast before; one without it, such as a
 * hand-built `{ tx, networkFee }`, throws "build result missing". The signer gets `built.tx`
 * itself and may change it in place, as with CCC's `signTransaction`; committing it again,
 * as after a declined signature, is fine: CCC's signers reset the witness they sign.
 * Before the broadcast, an input the signer's client cache marks spent by a pending send
 * is the `inputs-pending` step, before the wallet prompt; a refused signature is the
 * `not-signed` step and a passed deadline the `expired` step; anything else that fails
 * throws, a defect: a client that is not JSON-RPC, an input that differs from the output
 * that created it, a signer that changed the body, a fee above `networkFee`. After the
 * broadcast nothing throws, since the outcome exists on chain: a failed read is a `pending`
 * step with its `cause`. Each step after `sent` waits what is left of 10 seconds since the
 * previous one; the generator holds no timer between steps, so a caller's `break` stops it. Why each check and the
 * cache marks: sdk/docs/signing_and_broadcast.md; when a commit ends:
 * sdk/docs/confirmation.md.
 */
export async function* commitTransaction(
  signer: ccc.Signer,
  built: {
    tx: ccc.TransactionLike;
    networkFee: ccc.Num;
  },
): AsyncGenerator<CommitStep, void, undefined> {
  const { tx, networkFee } = built;
  const broadcastBefore = broadcastBeforeOf(built);
  // The status reads need it, so a client without one fails before the wallet prompt.
  const requestor = jsonRpcRequestor(signer.client);
  // Transaction.from reuses Transaction instances, which a signer may mutate in place.
  const requested = ccc.Transaction.from(tx).clone();
  const requestedBody = economicBody(requested);
  // The checks read through a verified client, whatever client the signer holds.
  const client = verifiedClient(signer.client);
  const inputs = await verifiedInputs(client, requested.inputs);
  // CCC's signTransaction is these two calls; split, so that only a refused signature is
  // an outcome.
  const prepared = await signer.prepareTransaction(tx);
  // The build's check again, last before the prompt: a send through this client since the
  // build, such as one made while the app sat on a preview, would get this one refused
  // after the user signed it. With one prompt at a time, none can mark an input after it.
  // No exemption: the bot's cache keeps no marks (sdk/node/src/bot/cache.ts).
  if (await spendsPending(signer.client, requested)) {
    yield { ok: false, reason: "inputs-pending", txHash: prepared.hash() };
    return;
  }
  let signed: ccc.Transaction;
  try {
    signed = await signer.signOnlyTransaction(prepared);
  } catch (cause) {
    yield {
      ok: false,
      reason: "not-signed",
      txHash: prepared.hash(),
      cause: asError(cause),
    };
    return;
  }
  if (economicBody(signed) !== requestedBody) {
    throw new Error("Signer altered the transaction inputs, outputs or outputs data");
  }
  const txHash = signed.hash();
  const fee = await verifiedFee(client, signed, inputs);
  // A plain JavaScript caller can leave the fee out: numFrom throws on undefined, where a
  // bare comparison of a bigint with it is false and would skip the check.
  const planned = ccc.numFrom(networkFee);
  if (fee > planned) {
    throw new Error(
      `Transaction ${txHash} pays ${String(fee)} shannons of fee, more than the ${String(planned)} planned`,
    );
  }
  if (broadcastBefore !== undefined && (await reached(client, broadcastBefore))) {
    yield { ok: false, reason: "expired", txHash };
    return;
  }

  const { cache } = signer.client;
  let answer = await broadcast(signer.client, signed, txHash);
  let marked = false;
  let step: CommitStep = { ok: true, status: "sent", txHash, cause: answer.cause };
  let yieldedAt: number;

  // One status read and what follows from it; a failed read is pending, with its cause.
  const settle = async (): Promise<CommitStep> => {
    try {
      // Raw verbosity-1 polling keeps a status-only rejection that CCC's typed transaction
      // response discards (its body is null, so CCC returns nothing).
      const { status, reason } = rawTransactionStatus(
        await requestor.request("get_transaction", [txHash, "0x1"]),
      );
      if (status === "committed") {
        // Held too, so it gets marked: a CCC cache that offered an input would otherwise keep
        // offering it, spent, until the page reloads.
        answer = {};
        return { ok: true, status, txHash };
      }
      if (status === "rejected") {
        const cause = reason === undefined ? undefined : recordedRejection(reason);
        return { ok: false, reason: "rejected", txHash, cause };
      }
      if (status === "pending" || status === "proposed") {
        // The node holds it, which acknowledges it as an accepted broadcast would.
        answer = {};
        return { ok: true, status: "pending", txHash };
      }
      if (status !== "unknown") {
        throw new Error(`The node gave no known status for transaction ${txHash}`);
      }
      // Once acknowledged, the transaction is only watched, never sent again: a fallback
      // backend that never saw it could refuse it for its own pool and record that, then
      // answer rejected while another backend commits it.
      if (answer.cause === undefined) {
        return { ok: true, status: "pending", txHash };
      }
      if (answer.refused === true) {
        return { ok: false, reason: "rejected", txHash, cause: answer.cause };
      }
      if (broadcastBefore !== undefined && (await reached(client, broadcastBefore))) {
        return { ok: false, reason: "abandoned", txHash, cause: answer.cause };
      }
      answer = await broadcast(signer.client, signed, txHash);
      return { ok: true, status: "pending", txHash, cause: answer.cause };
    } catch (error) {
      return { ok: true, status: "pending", txHash, cause: asError(error) };
    }
  };

  for (;;) {
    // Marks the send as CCC's sendTransaction does, so a CCC send or a build over the same
    // client keeps off its inputs, once a node answer holds it: an accepted send, or a
    // pending, proposed or committed status. The cache is advisory, trusted only to refuse a
    // build, and the outcome exists on chain whatever it holds, so a cache that throws leaves
    // this send unmarked rather than throwing after the broadcast. Set before the call, so a
    // mark that failed partway is still cleared on a rejection.
    if (!marked && answer.cause === undefined) {
      marked = true;
      await settled(async () => cache.markTransactions(signed));
    }
    if (marked && !step.ok) {
      // A rejection after marking, the only failed end that can follow one: CCC has no call
      // that takes back the marks of one send (ccc#378), so the whole cache goes, or its
      // inputs would refuse every build until a reload. A clear that throws leaves the marks,
      // the same accepted stall, rather than throwing after the broadcast. Undoing only this
      // send was rejected: a send chained on it must be undone too, and the cache finds such
      // a child only partly, through optional calls and bodies the memory cache evicts.
      await settled(async () => cache.clear());
    }
    yieldedAt = Date.now();
    yield step;
    if (!step.ok || step.status === "committed") {
      return;
    }
    // Only the rest of the interval: a caller that held the last step already waited.
    // Capped at the interval: a wall clock stepped back would stretch the wait by the step.
    await ccc.sleep(
      Math.min(STEP_INTERVAL_MS, yieldedAt + STEP_INTERVAL_MS - Date.now()),
    );
    step = await settle();
  }
}

/** Whether a fresh tip has reached `deadline`; a tip older than its bound throws. */
async function reached(
  client: ccc.Client,
  { epoch, tipMaxAgeMs }: BroadcastDeadline,
): Promise<boolean> {
  const tip = await client.getTipHeader();
  assertFresh(tip, tipMaxAgeMs);
  return epoch.compare(tip.epoch) <= 0;
}

/** A broadcast's answer: no `cause` when the node took it, else the failure. */
interface Answer {
  cause?: Error;
  refused?: boolean;
}

// The signature binds the bytes, so the node can only have accepted this exact
// transaction; its returned hash adds nothing and the local one stays the identity.
async function broadcast(
  client: ccc.Client,
  signed: ccc.Transaction,
  txHash: ccc.Hex,
): Promise<Answer> {
  try {
    await client.sendTransactionNoCache(signed);
  } catch (cause) {
    // A duplicate submission of this exact transaction is already accepted.
    if (!isDuplicateOf(cause, txHash)) {
      return { cause: asError(cause), refused: isRefusal(cause) };
    }
  }
  return {};
}

/**
 * Whether a send failure is the node refusing the transaction, by the shape of any copy of
 * CCC's client error: CKB's codes (rpc/src/error.rs) -301, an input it can't resolve,
 * -302, a failed verification, and -1100 to -1199, the pool's refusals, except -1107, a
 * duplicate it holds. Any other failure, a transport error or timeout included, says
 * nothing about whether the node took it.
 */
function isRefusal(cause: unknown): boolean {
  if (
    typeof cause !== "object" ||
    cause === null ||
    !("code" in cause) ||
    typeof cause.code !== "number"
  ) {
    return false;
  }
  const { code } = cause;
  return (
    code === -301 || code === -302 || (code <= -1100 && code >= -1199 && code !== -1107)
  );
}

// A step's cause is always an Error, so a caller handles one kind; anything else thrown
// is wrapped, kept as the wrapper's cause.
function asError(thrown: unknown): Error {
  if (thrown instanceof Error) {
    return thrown;
  }
  const message =
    typeof thrown === "object" &&
    thrown !== null &&
    "message" in thrown &&
    typeof thrown.message === "string"
      ? thrown.message
      : String(thrown);
  return new Error(message, { cause: thrown });
}

/**
 * CCC's client error for the reason a node recorded for a rejection, as a refused broadcast
 * gets one. The node records CKB's `PoolTransactionReject` as a JSON object of a `type`,
 * its variant, and a `description` (util/jsonrpc-types/src/pool.rs); a string description
 * is the message, any other reason the message as is, and `data` keeps the reason
 * unchanged. The `type` changes nothing here, so it goes unchecked.
 */
function recordedRejection(reason: string): ccc.ErrorClientBase {
  let record: unknown;
  try {
    record = JSON.parse(reason);
  } catch {
    // Not JSON: no description, so the reason itself is the message.
  }
  const description: unknown =
    typeof record === "object" && record !== null
      ? Reflect.get(record, "description")
      : undefined;
  return new ccc.ErrorClientBase({
    message: typeof description === "string" ? description : reason,
    data: reason,
  });
}

/** Runs a cache call whose failure, a sync throw included, changes no outcome of the commit. */
async function settled(call: () => Promise<void>): Promise<void> {
  try {
    await call();
  } catch {
    // Dropped on purpose: see the two callers.
  }
}

/**
 * Whether a send failure is CCC's duplicate answer naming this transaction, by shape: the
 * signer's client may come from another copy of CCC, whose `ErrorClientDuplicatedTransaction`
 * `instanceof` against this one misses. Among CCC errors, only that one carries a `txHash`.
 */
export function isDuplicateOf(
  cause: unknown,
  txHash: ccc.Hex,
): cause is Pick<ccc.ErrorClientDuplicatedTransaction, "txHash"> {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "txHash" in cause &&
    cause.txHash === txHash
  );
}

// The default lock signs each input as its OutPoint only, never the cell behind it, so
// the capacity, lock, type and data attached to an input are a node's claim: a node
// understating a plain cell's capacity or a UDT amount would turn the difference into
// fee or a burn on a transaction that passes every other check. The verified client reads
// the cell from its creating transaction, whose hash certifies its body.
async function verifiedInputs(
  client: ccc.Client,
  inputs: readonly ccc.CellInput[],
): Promise<ccc.Cell[]> {
  return Promise.all(
    inputs.map(async (input) => {
      const outPoint = input.previousOutput.toHex();
      const cell = await client.getCell(input.previousOutput);
      if (cell === undefined) {
        throw new Error(`Input ${outPoint} is not an output of a known transaction`);
      }
      if (
        (input.cellOutput !== undefined && !cell.cellOutput.eq(input.cellOutput)) ||
        (input.outputData !== undefined && input.outputData !== cell.outputData)
      ) {
        throw new Error(
          `Input ${outPoint} differs from the cell its transaction created`,
        );
      }
      return cell;
    }),
  );
}

// The fee the chain will take: the verified inputs' capacity, plus the interest a phase-2
// DAO input collects, less the outputs. Completion priced that interest through the
// signer's client at whatever header the node named, so a lower rate there shortened the
// change; the miner would keep the difference under any fee-rate ceiling. A node names
// which block created a cell; the chain values it at headers the transaction names in its
// deps, the deposit header at the number the cell's data records and the request header
// at the block that committed the request, which the node must prove
// (assertCommittedIn), once per request transaction. The deposit header is then the one
// the cell's data numbers and the request header the real request block, so dao.c's own
// rules settle the rest on chain. Re-pricing through a verified client was rejected: it reads
// the answer CCC read, so it catches only a node that changes it between two reads. This
// check also stands in for CCC's fee-rate ceiling, which sendTransactionNoCache skips.
async function verifiedFee(
  client: ccc.Client,
  signed: ccc.Transaction,
  inputs: readonly ccc.Cell[],
): Promise<ccc.Num> {
  const deps = new Set(signed.headerDeps);
  const proven = new Set<string>();
  let capacity = ccc.Zero;
  for (const cell of inputs) {
    capacity += cell.cellOutput.capacity;
    const { depositHeader, withdrawHeader } = await cell.getNervosDaoInfo(client);
    if (withdrawHeader === undefined) {
      continue;
    }
    if (!deps.has(depositHeader.hash) || !deps.has(withdrawHeader.hash)) {
      throw new Error(
        `Input ${cell.outPoint.toHex()} is valued at a header the transaction does not name`,
      );
    }
    const { txHash } = cell.outPoint;
    if (!proven.has(`${txHash}${withdrawHeader.hash}`)) {
      await assertCommittedIn(client, txHash, withdrawHeader);
      proven.add(`${txHash}${withdrawHeader.hash}`);
    }
    capacity += ccc.calcDaoProfit(cell.capacityFree, depositHeader, withdrawHeader);
  }
  return capacity - signed.getOutputsCapacity();
}

/**
 * Refuses unless the node proves `txHash` is among the transactions of `header`'s block.
 * An outpoint names its transaction, not the block that committed it, so a phase-2 input
 * valued at the request header the node names could otherwise be valued at another
 * request block of the same transaction. The proof is a Merkle path from the transaction
 * hash to the header's transactions root, which the header's own hash binds. Rejected:
 * reading the whole block, the same proof at up to hundreds of kilobytes; a second node,
 * trust in place of proof; valuing every request at the highest-numbered dep, which splits
 * withdrawals by block. Not cached: a request is spent once, so a pair is proven again only
 * when a failed send is rebuilt.
 */
async function assertCommittedIn(
  client: ccc.Client,
  txHash: ccc.Hex,
  header: ccc.ClientBlockHeader,
): Promise<void> {
  const requestor = jsonRpcRequestor(client);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- the node's answer, checked field by field in isCommittedIn.
  const proof = (await requestor.request("get_transaction_proof", [
    [txHash],
    header.hash,
  ])) as TransactionProof;
  if (!isCommittedIn(txHash, header, proof)) {
    throw new Error(`Transaction ${txHash} is not proven in block ${header.hash}`);
  }
}

/** The node's `get_transaction_proof` answer for one transaction, the fields checked. */
export interface TransactionProof {
  witnesses_root: ccc.Hex;
  proof: { indices: readonly ccc.Hex[]; lemmas: readonly ccc.Hex[] };
}

/**
 * Whether `proof` is a path from `txHash` to `header`'s transactions root. CKB builds that
 * root over two subtrees, `blake2b(raw transactions root || witnesses root)`, each a
 * complete binary Merkle tree whose node at position `i` has its parent at `(i - 1) / 2`
 * and is a left child when `i` is odd; the index is the leaf's position and the lemmas are
 * its siblings bottom up.
 */
export function isCommittedIn(
  txHash: ccc.Hex,
  header: ccc.ClientBlockHeader,
  { witnesses_root: witnessesRoot, proof }: TransactionProof,
): boolean {
  const [index, ...extra] = proof.indices;
  if (index === undefined || extra.length > 0) {
    return false;
  }
  let node = txHash;
  let position = Number(index);
  // A path with lemmas past the root walks to -1 and stays there, failing the last check.
  for (const lemma of proof.lemmas) {
    node = position % 2 === 1 ? ccc.hashCkb(node, lemma) : ccc.hashCkb(lemma, node);
    position = (position - 1) >> 1;
  }
  return position === 0 && ccc.hashCkb(node, witnessesRoot) === header.transactionsRoot;
}

// Hashing a body-only transaction reuses CCC serialization to freeze the ordered
// inputs, outputs and outputs data, while ignoring signer-owned witnesses and
// the cell/header deps a connector may still have to prepare.
function economicBody(tx: ccc.TransactionLike): ccc.Hex {
  const { inputs, outputs, outputsData } = ccc.Transaction.from(tx);
  return ccc.Transaction.from({ inputs, outputs, outputsData }).hash();
}

/**
 * A node's raw `get_transaction` status record (verbosity 1), the fields read here. Raw,
 * since CCC's typed read hides a rejected transaction behind a null body and so loses the
 * recorded reason; the body is never read.
 */
function rawTransactionStatus(response: unknown): {
  status: string | undefined;
  reason: string | undefined;
} {
  const record =
    typeof response === "object" &&
    response !== null &&
    "tx_status" in response &&
    typeof response.tx_status === "object" &&
    response.tx_status !== null
      ? response.tx_status
      : {};
  return {
    status:
      // A status that is not a string matches neither "rejected" nor "committed" either.
      // Stryker disable next-line ConditionalExpression,LogicalOperator: see above.
      "status" in record && typeof record.status === "string" ? record.status : undefined,
    reason:
      "reason" in record && typeof record.reason === "string" ? record.reason : undefined,
  };
}
