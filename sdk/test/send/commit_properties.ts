/**
 * `commitTransaction` against a model of its documented steps (sdk/docs/confirmation.md),
 * over any script of node answers, clock and tip moves: `sent` comes once and first, one
 * final step ends it, each wait is what is left of 10 s and never more, `expired` and
 * `abandoned` follow the tip and the deadline, and the cache is marked at the first
 * acknowledgment and cleared only on a rejection after it. The build result goes in whole
 * or as a copy, so a copy that keeps its internals keeps its deadline.
 *
 * Seed discipline: fast-check prints the failing seed and the shrunk counterexample on
 * failure. Set VITEST_FC_SEED=<seed> to replay that exact run.
 */
import { ccc } from "@ckb-ccc/core";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BroadcastDeadline } from "../../src/dao.ts";
import { commitTransaction, type CommitStep } from "../../src/send/commit_transaction.ts";
import { hash, headerLike, state } from "../transaction/base/support/sdk_core_support.ts";
import {
  built,
  commitFixture,
  duplicatedTransaction,
  TIP_EPOCH,
  TX_HASH,
} from "./support/commit_fixture.ts";

// This package is browser-safe and loads no node types; declare the one node
// global the seed hook needs instead of widening the package's program.
declare const process: { env: Record<string, string | undefined> };

const seedText = process.env["VITEST_FC_SEED"];
const runs = {
  numRuns: 300,
  ...(seedText === undefined ? {} : { seed: Number(seedText) }),
};

const STEP_MS = 10_000;
const MAX_AGE_MS = 60_000;
const DEADLINE: BroadcastDeadline = { epoch: TIP_EPOCH, tipMaxAgeMs: MAX_AGE_MS };
const NO_STATUS = `The node gave no known status for transaction ${TX_HASH}`;
const STALE = `Block is more than ${String(MAX_AGE_MS)} ms old`;
const LOST = new TypeError("fetch failed");
// The node records CKB's PoolTransactionReject as JSON; the cause is CCC's client error of
// its description.
const REJECT_REASON = JSON.stringify({
  type: "Resolve",
  description: "Resolve failed Dead(OutPoint(...))",
});
const REJECTED = new ccc.ErrorClientBase({
  message: "Resolve failed Dead(OutPoint(...))",
  data: REJECT_REASON,
}).message;
const REFUSALS = new Set([-301, -302, -1100, -1111, -1199]);

type ValueOf<A> = A extends fc.Arbitrary<infer T> ? T : never;

/** What the node's `send_transaction` does: a named answer, or a client error's code. */
const sendArb = fc.oneof(
  fc.constantFrom("accepted", "duplicate", "other-duplicate", "lost", "thrown"),
  fc.constantFrom(...REFUSALS),
  // Just outside the refusal codes, and -1107, a duplicate that names no transaction.
  fc.constantFrom(-300, -303, -1099, -1107, -1200),
);
type Send = ValueOf<typeof sendArb>;

const statusArb = fc.constantFrom(
  "committed",
  "pending",
  "proposed",
  "unknown",
  "unknown",
  "unknown",
  "rejected",
  "rejected-bare",
  "read-error",
  "malformed",
);
type Status = ValueOf<typeof statusArb>;

/** Where a tip's epoch sits against the deadline: one before, exactly at it, or past. */
const epochArb = fc.constantFrom(-1n, 0n, 0n, 1n);

const stepArb = fc.record({
  // How long the caller holds the step before asking for the next one.
  hold: fc.oneof(
    fc.constantFrom(0, 1, 9_999, 10_000, 10_001),
    fc.integer({ min: 0, max: 30_000 }),
  ),
  // A wall clock stepped back or forward between the steps.
  jump: fc.constantFrom(0, 0, 0, -3_600_000, -1, 1, 4_000, 3_600_000),
  status: statusArb,
  send: sendArb,
  tip: fc.record({ epoch: epochArb, stale: fc.constantFrom(false, false, false, true) }),
});
type Step = ValueOf<typeof stepArb>;

type Built = Parameters<typeof commitTransaction>[1];

/** The build result as the app hands it over. */
const COPIES = {
  whole: (result: Built): Built => result,
  spread: (result: Built): Built => ({ ...result }),
  extended: (result: Built): Built & { action: string } => ({
    ...result,
    action: "kept by the app",
  }),
  // A state spread over the result, or a result made by hand, has no deadline to keep.
  "state-spread": (result: Built): Built => ({ ...result, ...state() }),
  "hand-built": (result: Built): Built => ({
    tx: result.tx,
    networkFee: result.networkFee,
  }),
};

const scenarioArb = fc.record({
  hasDeadline: fc.constantFrom(true, true, false),
  // Mostly before the deadline, so the commit sends; else exactly at it or past.
  firstTip: fc.constantFrom(-1n, -1n, -1n, 0n, 1n),
  copy: fc.oneof(
    { arbitrary: fc.constantFrom("whole", "spread", "extended" as const), weight: 4 },
    { arbitrary: fc.constantFrom("state-spread", "hand-built" as const), weight: 1 },
  ),
  first: sendArb,
  steps: fc.array(stepArb, { maxLength: 8 }),
});
type Scenario = ValueOf<typeof scenarioArb>;

/** The step a script ends on when nothing before it ended the commit. */
const FINAL: Step = {
  hold: 0,
  jump: 0,
  status: "committed",
  send: "accepted",
  tip: { epoch: -1n, stale: false },
};

/** What a caller sees of one step, its cause by message. */
interface View {
  outcome: string;
  cause: string | undefined;
}

/** What a commit did: its steps and the calls the client saw, or what it threw. */
type Run =
  | { steps: View[]; sends: number; marks: number; clears: number }
  | { thrown: string; prepared: number };

afterEach(() => {
  vi.useRealTimers();
});

describe("commitTransaction properties", () => {
  it("follows the documented steps for any script of node answers, tips and clocks", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        await expect(run(scenario)).resolves.toEqual(model(scenario));
      }),
      runs,
    );
  });
});

/** Drives the commit through the scenario, checking each wait on the way. */
async function run(scenario: Scenario): Promise<Run> {
  const { signer, request, send, mark, clear, prepareTransaction } = commitFixture();
  let current: Step | undefined;
  let jumped = 0;
  // A clock that wall-clock jumps don't move: the time the fake timers have run.
  const monotonic = (): number => Date.now() - jumped;
  const readAt: number[] = [];
  vi.spyOn(signer.client, "getTipHeader").mockImplementation(async () => {
    await Promise.resolve();
    const tip = current?.tip ?? { epoch: scenario.firstTip, stale: false };
    return headerLike(0n, {
      epoch: DEADLINE.epoch.add([tip.epoch, 0n, 1n]),
      // Dated at the read, or well past the bound, wherever the clock has jumped.
      timestamp: BigInt(Date.now() - (tip.stale ? 2 * MAX_AGE_MS : 0)),
    });
  });
  request.mockImplementation(async () => {
    readAt.push(monotonic());
    await Promise.resolve();
    return statusRecord((current ?? FINAL).status);
  });
  send.mockImplementation(async () => {
    await Promise.resolve();
    const failure = failureOf(current?.send ?? scenario.first);
    if (failure !== undefined) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a client may throw anything; the commit must wrap it.
      throw failure.thrown;
    }
    return TX_HASH;
  });

  const steps = commitTransaction(
    signer,
    COPIES[scenario.copy](built(scenario.hasDeadline ? DEADLINE : undefined)),
  );
  const seen: CommitStep[] = [];
  try {
    const first = await steps.next();
    seen.push(...(first.done === true ? [] : [first.value]));
  } catch (error) {
    return {
      thrown: error instanceof Error ? error.message : String(error),
      prepared: prepareTransaction.mock.calls.length,
    };
  }
  for (const step of [...scenario.steps, FINAL]) {
    if (isFinal(seen.at(-1))) {
      break;
    }
    current = step;
    await vi.advanceTimersByTimeAsync(step.hold);
    vi.setSystemTime(Date.now() + step.jump);
    jumped += step.jump;
    const askedAt = monotonic();
    // What is left of 10 s since the last step, which ended the last advance.
    const wait = Math.min(STEP_MS, Math.max(0, STEP_MS - step.hold - step.jump));
    const answered: { result?: IteratorResult<CommitStep, void> } = {};
    // After the broadcast nothing throws: a rejection fails the property as it is.
    const asked = (async (): Promise<void> => {
      answered.result = await steps.next();
    })();
    await vi.advanceTimersByTimeAsync(wait);
    await Promise.race([asked, Promise.resolve()]);
    if (answered.result === undefined) {
      throw new Error("The commit waited longer than what is left of 10 s");
    }
    expect(readAt.at(-1), "the commit read before what is left of 10 s").toBe(
      askedAt + wait,
    );
    seen.push(...(answered.result.done === true ? [] : [answered.result.value]));
  }
  await expect(steps.next()).resolves.toEqual({ done: true, value: undefined });
  for (const step of seen) {
    expect(step.txHash).toBe(TX_HASH);
    expect(step.cause ?? new Error("none")).toBeInstanceOf(Error);
  }
  return {
    steps: seen.map((step) => ({
      outcome: step.ok ? step.status : step.reason,
      // A stale tip's cause names its block, which the model leaves out.
      cause: step.cause?.message.replace(/^Block 0x[0-9a-f]{64} /, "Block "),
    })),
    sends: send.mock.calls.length,
    marks: mark.mock.calls.length,
    clears: clear.mock.calls.length,
  };
}

function isFinal(step: CommitStep | undefined): boolean {
  return step !== undefined && (!step.ok || step.status === "committed");
}

/** What the node's raw status read answers; a failed read throws. */
function statusRecord(status: Status): {
  transaction: null;
  tx_status: { status: string; reason?: string };
} {
  if (status === "read-error") {
    throw LOST;
  }
  const record = {
    committed: { status },
    pending: { status },
    proposed: { status },
    unknown: { status },
    rejected: { status, reason: REJECT_REASON },
    "rejected-bare": { status: "rejected" },
    malformed: { status: "dropped" },
  }[status];
  return { transaction: null, tx_status: record };
}

/** What the scripted send throws, none when the node takes it. */
function failureOf(send: Send): { thrown: Error | string } | undefined {
  if (typeof send === "number") {
    return {
      thrown: new ccc.ErrorClientBase({ code: send, message: "refused", data: "" }),
    };
  }
  return {
    accepted: undefined,
    duplicate: { thrown: duplicatedTransaction(TX_HASH) },
    "other-duplicate": { thrown: duplicatedTransaction(hash("83")) },
    lost: { thrown: LOST },
    thrown: { thrown: "boom" },
  }[send];
}

/**
 * What the documentation gives for the scenario. A send acknowledges the transaction when
 * the node took it or names it a duplicate; a refusal is final only while the node doesn't
 * know the transaction; after an acknowledgment it is only watched.
 */
function model({ hasDeadline, firstTip, copy, first, steps }: Scenario): Run {
  if (copy === "state-spread" || copy === "hand-built") {
    return { thrown: "build result missing", prepared: 0 };
  }
  if (hasDeadline && firstTip >= 0n) {
    return {
      steps: [{ outcome: "expired", cause: undefined }],
      sends: 0,
      marks: 0,
      clears: 0,
    };
  }
  const watch = new Watch(hasDeadline);
  watch.send(first);
  watch.steps.push({ outcome: "sent", cause: watch.cause });
  for (const step of [...steps, FINAL]) {
    const end = watch.read(step);
    if (end !== undefined) {
      watch.steps.push(end);
      const cleared = end.outcome === "rejected" && watch.marked;
      return {
        steps: watch.steps,
        sends: watch.sends,
        marks: watch.marked ? 1 : 0,
        clears: cleared ? 1 : 0,
      };
    }
  }
  throw new Error("Every script ends committed");
}

/** The model's state of one commit after `sent`. */
class Watch {
  /** The last send's failure; none once the node holds the transaction. */
  public cause: string | undefined;
  public refused = false;
  public sends = 0;
  public marked = false;
  public readonly steps: View[] = [];

  private readonly hasDeadline: boolean;

  constructor(hasDeadline: boolean) {
    this.hasDeadline = hasDeadline;
  }

  public send(send: Send): void {
    const failure = send === "duplicate" ? undefined : failureOf(send);
    this.sends += 1;
    const thrown = failure?.thrown;
    this.cause = typeof thrown === "string" ? thrown : thrown?.message;
    this.refused = typeof send === "number" && REFUSALS.has(send);
    this.marked ||= failure === undefined;
  }

  /** One status read: the final step it ends on, or none after a pending one. */
  public read({ status, send, tip }: Step): View | undefined {
    if (status === "committed") {
      this.marked = true;
      return { outcome: "committed", cause: undefined };
    }
    if (status === "rejected" || status === "rejected-bare") {
      return {
        outcome: "rejected",
        cause: status === "rejected" ? REJECTED : undefined,
      };
    }
    if (status === "pending" || status === "proposed") {
      // The node holds it, which acknowledges it as an accepted send would.
      this.cause = undefined;
      this.marked = true;
    }
    const cause = {
      "read-error": LOST.message,
      malformed: NO_STATUS,
      pending: undefined,
      proposed: undefined,
      unknown: undefined,
    }[status];
    if (status !== "unknown" || this.cause === undefined) {
      this.steps.push({ outcome: "pending", cause });
      return undefined;
    }
    if (this.refused) {
      return { outcome: "rejected", cause: this.cause };
    }
    if (this.hasDeadline && tip.stale) {
      this.steps.push({ outcome: "pending", cause: STALE });
      return undefined;
    }
    if (this.hasDeadline && tip.epoch >= 0n) {
      return { outcome: "abandoned", cause: this.cause };
    }
    this.send(send);
    this.steps.push({ outcome: "pending", cause: this.cause });
    return undefined;
  }
}
