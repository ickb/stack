/**
 * A model of the action section, run against the real page: the account query, the preview
 * query, the settle wait and the attempt, on the app's QueryClient under fake timers. Only
 * the SDK's read, build and commit are doubles, each answering when a command says.
 *
 * The model restates the documented rules (interface/docs/signing.md,
 * sdk/docs/terminology.md) from what the user and the network did, never from what the page
 * shows; after every command the page must show what the model says. One case the docs leave
 * open is accepted either way: while a typed amount settles beside the preview of the
 * previous one, the page shows that preview with its button live, while the status flag's
 * own comment counts a settling amount as preparing.
 *
 * Replay a failure with `VITEST_FC_SEED=<seed>`, as fast-check prints it.
 */
import { ccc } from "@ckb-ccc/ccc";
import type { ickb as Sdk } from "@ickb/sdk";
import { byte32FromByte } from "@ickb/testkit";
import fc from "fast-check";
import {
  Children,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { expect, it, vi } from "vitest";
import type * as ActionTransaction from "../../src/action/actionTransaction.ts";
import { ORDER_CELLS, state, txWithInput } from "../action/fixtures/transaction.ts";
import { elementProps } from "../support/react.ts";
import { inAct, renderHook } from "../support/renderHook.ts";
import { walletConfig } from "./fixtures/data.ts";
import { transactMock } from "./fixtures/environment.ts";
import {
  Action,
  App,
  CKB,
  ickb,
  queryClient,
  type ActionLayout,
} from "./fixtures/modules.ts";

declare const process: { env: Record<string, string | undefined> };

type ActionProps = Parameters<typeof Action>[0];
type LayoutProps = Parameters<typeof ActionLayout>[0];
type Plan = Sdk.ConversionTransactionResult;
type SendablePlan = Extract<Plan, { ok: true }>;
type Refusal = Extract<Plan, { ok: false }>;
type Phase = "idle" | "preparing" | "signing" | "confirming";
type Resolvers<T> = ReturnType<typeof Promise.withResolvers<T>>;
type Answer = Sdk.CommitStep | Error;

// The environment mocks the attempt for the other hook tests; here it runs for real.
const { transact } = await vi.importActual<typeof ActionTransaction>(
  "../../src/action/actionTransaction.ts",
);

const settleMs = 300;
const minute = 60_000;
/** A failed read retries after one second, then two. */
const failedReadMs = 3000;
/**
 * No wait past two minutes: an unobserved preview leaves the cache after five, and the model
 * keeps every one.
 */
const waitBudgetMs = 2 * minute;
const maxAmount = 2n * CKB;
const balance = 3n * CKB;
const txHash = byte32FromByte("ab");

const warning = (text: string): string => `⚠\u{FE0E} ${text}`;
const preparing = "Preparing preview...";
const somethingWrong = "Something went wrong. Please try again later.";
const commitFailures = {
  expired:
    "The conversion's deadline passed while you were signing. Nothing was sent. Review the refreshed preview and sign again.",
  abandoned: `The conversion's deadline passed before the network took the transaction, so it will not be sent again. It may still confirm: check it on the explorer. Hash: ${txHash}`,
  rejected: `Transaction rejected: dead input. Hash: ${txHash}`,
};
const silentRejection = `Transaction rejected: the network gave no reason. Hash: ${txHash}`;
const commitLabels: Partial<Record<Phase, string>> = {
  signing: "Waiting for signature...",
  confirming: "Confirming...",
};

/** What a user may type, by what it means. */
const texts: Record<string, { amount: bigint | undefined; error: string }> = {
  "": { amount: 0n, error: "" },
  "0": { amount: 0n, error: "" },
  "1": { amount: CKB, error: "" },
  "1.5": { amount: (3n * CKB) / 2n, error: "" },
  "2.5": { amount: (5n * CKB) / 2n, error: "" },
  "9": { amount: 9n * CKB, error: "" },
  ".": { amount: undefined, error: "" },
  "1e2": {
    amount: undefined,
    error: "Enter a decimal amount with up to 8 decimal places",
  },
};

/** A preview query's cache entry. */
interface Entry {
  data: Plan | undefined;
  error: boolean;
  fetching: boolean;
  /** What a cancel restores: the entry as its fetch found it. */
  revert: { data: Plan | undefined; error: boolean };
}

/** A read or build the page started. */
interface Call {
  /** The page still awaits its answer. */
  live: boolean;
  /** Its double has answered. */
  answered: boolean;
  /** The preview this build fills, or none for the attempt's own. */
  readonly key?: string;
  readonly amount?: bigint;
  readonly state?: Sdk.State;
}

interface StateSpec {
  collectable: boolean;
  /** None, then one position: due in minutes, in hours, past and late, past. */
  converting: number;
}

interface View {
  action: string;
  disabled: boolean;
  isDone: boolean;
  message: string;
  fee: string;
  maturity: string;
}

/** A preview whose build threw. */
const unavailable = { ok: false, reason: "unavailable" } as const;
type Shown = Plan | typeof unavailable | undefined;

/** What the user and the network did, and what the rules make of it. */
class Model {
  public readonly previews = new Map<string, Entry>();
  public readonly reads: Call[] = [];
  public readonly builds: Call[] = [];
  /** What the attempts handed the wallet. */
  public readonly commits: SendablePlan[] = [];
  public readonly trace: string[] = [];
  public readonly start: number;
  public clock: number;
  public text: string;
  public settled: bigint | undefined;
  public state: Sdk.State | undefined;
  /** When the account read last landed: each read keys its own preview. */
  public stateAt = 0;
  public stateError = false;
  public read: number | undefined;
  public phase: Phase = "idle";
  public message = "";
  public failure = "";
  public confirmation = "";
  public frozen: SendablePlan | undefined;
  /** When the typed amount last changed. */
  private editedAt: number;
  private attemptRead: number | undefined;
  private attemptBuild: number | undefined;
  private attemptAmount = 0n;
  /** The preview key the query observes while enabled. */
  private observed: string | undefined;
  private states = 0;

  constructor(
    public readonly isCkb2Udt: boolean,
    text: string,
    now: number,
  ) {
    this.start = now;
    this.clock = now;
    this.text = text;
    this.editedAt = now - settleMs;
    this.settled = this.typed;
    this.startRead();
  }

  public get typed(): bigint | undefined {
    return texts[this.text]?.amount;
  }

  public get isFrozen(): boolean {
    return this.phase !== "idle";
  }

  public get previewKey(): string {
    return `${String(this.stateAt)}:${String(this.settled)}`;
  }

  /** A typed amount still settling beside the preview of the previous one. */
  public get isSettling(): boolean {
    return (
      this.typed !== undefined &&
      this.settled !== undefined &&
      this.typed !== this.settled
    );
  }

  public get liveRead(): number | undefined {
    return this.read !== undefined && this.reads[this.read]?.live === true
      ? this.read
      : undefined;
  }

  /** Calls the page stopped awaiting, their doubles not yet answered. */
  public lateCalls(calls: readonly Call[]): number[] {
    return calls.flatMap((call, index) => (!call.live && !call.answered ? [index] : []));
  }

  /** Moves the clock: the typed amount settles once it has held still long enough. */
  public advance(ms: number): void {
    this.clock += ms;
    if (this.clock - this.editedAt >= settleMs) {
      this.settled = this.typed;
    }
    this.observe();
  }

  public startRead(): number {
    this.reads.push({ live: true, answered: false });
    this.read = this.reads.length - 1;
    // A query without data forgets its error as it reads again.
    this.stateError &&= this.state !== undefined;
    return this.read;
  }

  /** An edit of the draft drops the last attempt's outcome. */
  public type(text: string): void {
    if (texts[text]?.amount !== this.typed) {
      this.editedAt = this.clock;
      this.failure = "";
      this.confirmation = "";
    }
    this.text = text;
  }

  public click(): void {
    // The cancel at the click: nothing in flight lands under the attempt.
    for (const read of this.reads) {
      read.live = false;
    }
    for (const build of this.builds) {
      const entry = build.key === undefined ? undefined : this.previews.get(build.key);
      if (build.live && entry !== undefined) {
        Object.assign(entry, entry.revert, { fetching: false });
      }
      build.live = false;
    }
    this.attemptAmount = this.typed ?? 0n;
    this.phase = "preparing";
    this.message = preparing;
    this.failure = "";
    this.confirmation = "";
    this.attemptRead = this.startRead();
    this.observe();
  }

  public landRead(index: number, landed: Sdk.State): void {
    this.reads[index] = { live: false, answered: true };
    this.read = undefined;
    this.state = landed;
    this.stateAt = this.clock;
    this.stateError = false;
    if (index === this.attemptRead) {
      this.attemptRead = undefined;
      this.builds.push({
        live: true,
        answered: false,
        amount: this.attemptAmount,
        state: landed,
      });
      this.attemptBuild = this.builds.length - 1;
    }
    this.observe();
  }

  public failRead(index: number): void {
    this.advance(failedReadMs);
    this.reads[index] = { live: false, answered: true };
    this.read = undefined;
    if (index === this.attemptRead) {
      this.failure = "Unable to load iCKB data";
      this.endAttempt();
    } else {
      this.stateError = true;
    }
  }

  public landBuild(index: number, result: Plan | Error): void {
    const call = this.builds[index];
    if (call === undefined) {
      return;
    }
    call.live = false;
    call.answered = true;
    if (index === this.attemptBuild) {
      this.attemptBuild = undefined;
      this.landAttemptBuild(result);
      return;
    }
    const entry = call.key === undefined ? undefined : this.previews.get(call.key);
    if (entry === undefined) {
      return;
    }
    entry.fetching = false;
    entry.error = result instanceof Error;
    entry.data = result instanceof Error ? entry.data : result;
  }

  /** The wallet's or the chain's answer to the attempt's commit. */
  public step(answer: Answer): void {
    if (answer instanceof Error) {
      this.failure = somethingWrong;
    } else if (answer.ok && answer.status !== "committed") {
      this.phase = "confirming";
      this.message =
        answer.cause === undefined
          ? "Transaction sent. Waiting for network confirmation..."
          : "Transaction sent. Retrying network confirmation...";
      return;
    } else if (answer.ok) {
      this.type("");
      this.confirmation = `Transaction confirmed. Hash: ${answer.txHash}`;
    } else if (answer.reason === "rejected" && answer.cause === undefined) {
      this.failure = silentRejection;
    } else if (answer.reason !== "not-signed") {
      this.failure = commitFailures[answer.reason];
    }
    this.endAttempt();
  }

  /** Marks a late call answered, its answer ignored. */
  public dropLate(calls: "reads" | "builds", index: number): void {
    const call = this[calls][index];
    if (call !== undefined) {
      call.answered = true;
    }
  }

  /** A state as a read returns it: converting or not, something collectable or not. */
  public landedState({ collectable, converting }: StateSpec): Sdk.State {
    this.states += 1;
    const position = {
      txHash: byte32FromByte("31"),
      direction: "ickb-to-ckb" as const,
      amount: CKB,
      progress: 0.5,
      createdAt: new Date(0),
    };
    // Due in three minutes, in two hours, past and late, past and on time.
    const readyIn = [3 * minute, 2 * 60 * minute + 1, -minute, -minute][converting - 1];
    return state({
      ckbNative: balance,
      ickbNative: balance,
      ckbConvertible: maxAmount,
      ickbConvertible: maxAmount,
      hasCollectable: collectable,
      ckbConverting: readyIn === undefined ? 0n : CKB,
      positions: [
        ...(collectable ? [{ ...position, collectable: "all" as const }] : []),
        ...(readyIn === undefined
          ? []
          : [
              {
                ...position,
                collectable: "none" as const,
                readyAt: new Date(this.clock + readyIn),
                isLate: converting === 3,
              },
            ]),
      ],
      // Each read its own state, so a build's state tells which read it came from.
      apyPercent: this.states,
    });
  }

  /** The preview query: an enabled query on a new key builds, unless that key already does. */
  private observe(): void {
    if (this.isFrozen) {
      this.observed = undefined;
      return;
    }
    const key = this.previewKey;
    if (key === this.observed) {
      return;
    }
    this.observed = key;
    if (this.state === undefined || this.settled === undefined) {
      return;
    }
    const entry = this.previews.get(key) ?? {
      data: undefined,
      error: false,
      fetching: false,
      revert: { data: undefined, error: false },
    };
    this.previews.set(key, entry);
    if (entry.fetching) {
      return;
    }
    entry.revert = { data: entry.data, error: entry.error };
    // A query without data forgets its error as it builds again.
    entry.error &&= entry.data !== undefined;
    entry.fetching = true;
    this.builds.push({
      live: true,
      answered: false,
      key,
      amount: this.settled,
      state: this.state,
    });
  }

  private landAttemptBuild(result: Plan | Error): void {
    if (result instanceof Error) {
      this.failure = somethingWrong;
    } else if (result.ok) {
      this.frozen = result;
      this.message = intent(this, result);
      this.phase = "signing";
      this.commits.push(result);
      return;
    } else {
      this.failure = refusal(this, result);
    }
    this.endAttempt();
  }

  private endAttempt(): void {
    this.phase = "idle";
    this.frozen = undefined;
    this.attemptRead = undefined;
    this.attemptBuild = undefined;
    // The held read is stale: the account is read again at once.
    this.startRead();
    this.observe();
  }
}

/** The SDK doubles: each call waits for the answer a command gives. */
class Network {
  public readonly reads: Array<Resolvers<Sdk.State>> = [];
  public readonly builds: Array<Resolvers<Plan>> = [];
  public wallet: Resolvers<Answer> | undefined;
  /** Reads to reject at once: a failed read's retries. */
  private failing = 0;

  public async readState(): Promise<Sdk.State> {
    if (this.failing > 0) {
      this.failing -= 1;
      throw new Error("read failed");
    }
    const read = Promise.withResolvers<Sdk.State>();
    this.reads.push(read);
    return read.promise;
  }

  public async build(): Promise<Plan> {
    const build = Promise.withResolvers<Plan>();
    this.builds.push(build);
    return build.promise;
  }

  public async *commit(): AsyncGenerator<Sdk.CommitStep, void, undefined> {
    for (;;) {
      this.wallet = Promise.withResolvers();
      const answer = await this.wallet.promise;
      if (answer instanceof Error) {
        throw answer;
      }
      yield answer;
      if (!answer.ok || answer.status === "committed") {
        return;
      }
    }
  }

  /** Fails read `index` and both its retries. */
  public async failRead(index: number): Promise<void> {
    this.failing = 2;
    this.reads[index]?.reject(new Error("read failed"));
    await flush(failedReadMs);
    this.failing = 0;
  }
}

interface Harness {
  readonly network: Network;
  readonly setText: () => (text: string) => void;
  readonly layout: () => LayoutProps;
  readonly rerender: () => Promise<void>;
  readonly unmount: () => Promise<void>;
}

/** The status of a refused build, as the terminology names each reason. */
function refusal(m: Model, result: Refusal): string {
  return {
    "amount-too-small": `Enter at least 34 ${m.isCkb2Udt ? "CKB" : "iCKB"}`,
    "insufficient-ckb": "More CKB than you have",
    "insufficient-ickb": "More iCKB than you have",
    "exceeds-one-transaction": "More than one transaction can convert",
    "insufficient-capacity": "Not enough spare CKB for the cells and the network fee",
    "inputs-pending": "Another transaction is confirming",
    "nothing-to-collect": "Nothing to collect yet",
  }[result.reason];
}

/** What a signable preview does: a collection says whether anything keeps converting. */
function intent(m: Model, plan: SendablePlan): string {
  const isConverting = (m.state?.ckbConverting ?? 0n) > 0n;
  if (plan.conversionKind === "collect-only") {
    return isConverting
      ? "Collects what is ready, the rest keeps converting."
      : "Collects everything that was converting.";
  }
  const how =
    plan.conversionKind === "order"
      ? "Converts when a bot fills it, estimated below."
      : "Part converts at a fixed time, the rest when a bot fills it, estimated below.";
  const collects =
    m.state?.hasCollectable === true ? " Also collects converted funds." : "";
  return `${how} Includes 295 CKB of cell space, returned when collected.${collects}`;
}

/** Everything a transaction costs: a collection only its network fee. */
function costOf(plan: SendablePlan): bigint {
  return plan.conversionKind === "collect-only"
    ? plan.networkFee
    : plan.conversionFee + plan.networkFee;
}

function shownPreview(m: Model): Shown {
  if (m.frozen !== undefined) {
    return m.frozen;
  }
  if (m.settled === undefined) {
    return undefined;
  }
  const entry = m.previews.get(m.previewKey);
  return entry?.error === true ? unavailable : entry?.data;
}

/** The "Ready:" value: the latest date of what converts, the preview's included. */
function readyLabel(m: Model, shown: Shown, loaded: Sdk.State): string {
  const isConverting = loaded.ckbConverting > 0n;
  const signable = shown?.ok === true ? shown : undefined;
  if (shown === undefined || (signable === undefined && !isConverting)) {
    return "...";
  }
  const dated = loaded.positions.flatMap((position) =>
    position.collectable === "all" ? [] : [position],
  );
  const readyAts = dated.map((position) => position.readyAt.getTime());
  if (signable !== undefined && signable.conversionKind !== "collect-only") {
    readyAts.push(signable.readyAt.getTime());
  }
  if (readyAts.length === 0) {
    return "collectable";
  }
  const remaining = Math.max(...readyAts) - m.clock;
  if (remaining <= 0) {
    return dated.some((position) => position.isLate)
      ? "taking longer than usual"
      : "any moment";
  }
  const relative = new Intl.RelativeTimeFormat("en-US");
  if (remaining <= 90 * minute) {
    return relative.format(Math.ceil(remaining / minute), "minute");
  }
  return relative.format(Math.ceil(remaining / (60 * minute)), "hour");
}

function missingStateView(m: Model): View {
  const common = { isDone: m.read === undefined, fee: "...", maturity: "..." };
  return m.stateError
    ? {
        ...common,
        action: "Retry",
        disabled: false,
        message: warning("Unable to load iCKB data"),
      }
    : {
        ...common,
        action: "request conversion",
        disabled: true,
        message: "Loading iCKB data...",
      };
}

/** What the section must show; while an amount settles, either reading of the docs. */
function expectedViews(m: Model): View[] {
  const loaded = m.state;
  if (loaded === undefined) {
    return [missingStateView(m)];
  }
  const amount = m.typed;
  const shown = shownPreview(m);
  const isStateFetching = m.read !== undefined;
  const isPreviewFetching =
    !m.isFrozen &&
    m.settled !== undefined &&
    m.previews.get(m.previewKey)?.fetching === true;
  const isFetching = isStateFetching || isPreviewFetching;
  const signable = shown?.ok === true ? shown : undefined;
  const fee = signable === undefined ? undefined : costOf(signable);
  const collects = amount === 0n && loaded.hasCollectable;
  const common = {
    action:
      commitLabels[m.phase] ??
      (collects ? "collect converted funds" : "request conversion"),
    isDone: !isFetching && !m.isFrozen,
    fee: fee === undefined ? "..." : `${ccc.fixedPointToString(fee)} CKB`,
    maturity: readyLabel(m, shown, loaded),
  };
  const view = (settlingPrepares: boolean): View => {
    const isUnsettled = settlingPrepares && m.isSettling;
    return {
      ...common,
      disabled:
        m.isFrozen ||
        amount === undefined ||
        isFetching ||
        signable === undefined ||
        isUnsettled,
      message: statusLine(m, shown, {
        isStateFetching,
        isPreparing: isPreviewFetching || isUnsettled,
      }),
    };
  };
  return m.isSettling ? [view(false), view(true)] : [view(false)];
}

function statusLine(
  m: Model,
  shown: Shown,
  { isStateFetching, isPreparing }: { isStateFetching: boolean; isPreparing: boolean },
): string {
  if (m.failure !== "") {
    return warning(m.failure);
  }
  if (m.confirmation !== "") {
    return m.confirmation;
  }
  if (m.isFrozen) {
    return m.message;
  }
  const amount = m.typed;
  if (amount === undefined) {
    const error = texts[m.text]?.error ?? "";
    return error === "" ? "Finish entering the amount." : warning(error);
  }
  if (isStateFetching) {
    return "Refreshing iCKB data...";
  }
  if (isPreparing || shown === undefined) {
    return preparing;
  }
  if (shown.ok) {
    return intent(m, shown);
  }
  if (shown.reason === "unavailable") {
    return warning("Preview unavailable");
  }
  if (shown.reason !== "nothing-to-collect") {
    return warning(refusal(m, shown));
  }
  // The terminology has no words for this: a preview with nothing to collect, beside a
  // typed amount to convert, shows only while that amount settles.
  return amount > 0n
    ? "No conversion request available for this amount"
    : refusal(m, shown);
}

/** The flattened text of a status, its linked hash included. */
function textOf(node: ReactNode): string {
  if (typeof node === "string") {
    return node;
  }
  if (!isValidElement(node)) {
    return "";
  }
  const { children, href } = elementProps<{ children?: ReactNode; href?: string }>(node);
  const parts = Children.toArray(children);
  // A link carries the hash, then its arrow.
  return href === undefined
    ? parts.map((part) => textOf(part)).join("")
    : textOf(parts[0]);
}

function fieldsOf(view: View): string {
  return JSON.stringify([
    view.action,
    view.disabled,
    view.isDone,
    view.message,
    view.fee,
    view.maturity,
  ]);
}

async function flush(ms = 0): Promise<void> {
  await inAct(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  // An attempt's next step waits on a zero-delay task the first advance may have queued.
  await inAct(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** Matches the doubles' calls to the model's, then the section to the model. */
async function verify(m: Model, h: Harness): Promise<void> {
  // The poll: a read every minute while none is under way, never during an attempt.
  if (
    h.network.reads.length === m.reads.length + 1 &&
    !m.isFrozen &&
    m.read === undefined
  ) {
    m.startRead();
  }
  // A retry is a read call too, rejected at once: only a read the page awaits counts.
  expect(h.network.reads).toHaveLength(m.reads.length);
  const direction = m.isCkb2Udt ? "ckb-to-ickb" : "ickb-to-ckb";
  // Structural sharing copies a read that changed: a build gets an equal state, not the same.
  expect(
    vi
      .mocked(ickb.buildConversionTransaction)
      .mock.calls.map(([, built, toward, amount]) => ({ built, toward, amount })),
  ).toStrictEqual(
    m.builds.map(({ state: built, amount }) => ({ built, toward: direction, amount })),
  );
  expect(
    vi.mocked(ickb.commitTransaction).mock.calls.map(([, built]) => built),
  ).toStrictEqual(m.commits);
  // The "Ready:" label counts from the clock at the last render.
  await h.rerender();
  const layout = h.layout();
  const shown: View = {
    action: layout.action,
    disabled: layout.disabled,
    isDone: layout.isDone,
    message: textOf(layout.message),
    fee: layout.fee,
    maturity: layout.maturity,
  };
  const views = expectedViews(m);
  // Diffed against the reading it matches, or the code's own when it matches none.
  const expected = views.find((view) => fieldsOf(view) === fieldsOf(shown)) ?? views[0];
  expect(shown).toStrictEqual(expected);
}

class Command implements fc.AsyncCommand<Model, Harness> {
  constructor(
    private readonly label: string,
    private readonly when: (m: Model) => boolean,
    /** Runs the event on both sides and names what happened. */
    private readonly act: (m: Model, h: Harness) => Promise<string>,
  ) {}

  // fast-check hands the model in read-only; the guards only read it.
  public check(m: Model): boolean {
    return this.when(m);
  }

  public async run(m: Model, h: Harness): Promise<void> {
    // An answer is named once it is drawn: the failure lists what happened, in order.
    m.trace.push(await this.act(m, h));
    try {
      await verify(m, h);
    } catch (error) {
      throw new Error(`After: ${m.trace.join("; ")}`, { cause: error });
    }
  }

  public toString(): string {
    return this.label;
  }
}

/** What the SDK may answer a build of `amount`, by where the amount lies. */
const noCapacity: Plan = { ok: false, reason: "insufficient-capacity", cause: undefined };

function buildAnswers(m: Model, amount: bigint, readyIn: number): Array<Plan | Error> {
  const failed = new Error("planner failed");
  const refused = (
    reason: Exclude<Refusal["reason"], "amount-too-small" | "insufficient-capacity">,
  ): Plan => ({ ok: false, reason });
  if (amount === 0n) {
    return [
      { ok: true, tx: txWithInput("aa"), networkFee: 7n, conversionKind: "collect-only" },
      refused("nothing-to-collect"),
      refused("inputs-pending"),
      failed,
    ];
  }
  if (amount > balance) {
    return [refused(m.isCkb2Udt ? "insufficient-ckb" : "insufficient-ickb"), failed];
  }
  if (amount > maxAmount) {
    return [m.isCkb2Udt ? noCapacity : refused("exceeds-one-transaction"), failed];
  }
  const plan = (conversionKind: "order" | "direct-plus-order"): Plan => ({
    ok: true,
    tx: txWithInput("bb"),
    networkFee: 9n,
    conversionFee: 30n,
    cellSpace: ORDER_CELLS,
    readyAt: new Date(m.clock + readyIn),
    conversionKind,
  });
  return [
    plan("order"),
    plan("direct-plus-order"),
    { ok: false, reason: "amount-too-small", minimum: 34n * CKB },
    noCapacity,
    refused("inputs-pending"),
    failed,
  ];
}

const walletAnswers: Answer[] = [
  { ok: true, status: "sent", txHash },
  { ok: true, status: "sent", txHash, cause: new Error("no answer") },
  { ok: false, reason: "not-signed", txHash, cause: new Error("declined") },
  { ok: false, reason: "expired", txHash },
  new Error("input changed"),
];
const chainAnswers: Answer[] = [
  { ok: true, status: "pending", txHash },
  { ok: true, status: "pending", txHash, cause: new Error("read failed") },
  { ok: true, status: "committed", txHash },
  { ok: false, reason: "abandoned", txHash },
  { ok: false, reason: "rejected", txHash, cause: new Error("dead input") },
  { ok: false, reason: "rejected", txHash },
];

function nameOf(answer: Plan | Answer): string {
  if (answer instanceof Error) {
    return "throws";
  }
  const cause = "cause" in answer && answer.cause !== undefined ? " with a cause" : "";
  if (!answer.ok) {
    return `${answer.reason}${cause}`;
  }
  return "status" in answer ? `${answer.status}${cause}` : answer.conversionKind;
}

interface Draw {
  which: number;
  /** The answer's place in its list: the first, a signable preview or a send, most often. */
  choice: number;
  /** A read fails, with its retries. */
  fails: boolean;
  spec: StateSpec;
  readyIn: number;
}

async function answerRead(
  m: Model,
  h: Harness,
  index: number,
  draw: Draw,
): Promise<string> {
  if (draw.fails) {
    m.failRead(index);
    await h.network.failRead(index);
    return "the account read fails";
  }
  const landed = m.landedState(draw.spec);
  m.landRead(index, landed);
  h.network.reads[index]?.resolve(landed);
  await flush();
  return `the account read lands ${JSON.stringify(draw.spec)}`;
}

async function answerBuild(
  m: Model,
  h: Harness,
  index: number,
  draw: Draw,
): Promise<string> {
  const amount = m.builds[index]?.amount ?? 0n;
  const answers = buildAnswers(m, amount, draw.readyIn);
  const result = answers[draw.choice % answers.length] ?? new Error("no answer");
  m.landBuild(index, result);
  if (result instanceof Error) {
    h.network.builds[index]?.reject(result);
  } else {
    h.network.builds[index]?.resolve(result);
  }
  await flush();
  return `the build of ${ccc.fixedPointToString(amount)} answers ${nameOf(result)}`;
}

async function answerCommit(m: Model, h: Harness, draw: Draw): Promise<string> {
  const answers = m.phase === "signing" ? walletAnswers : chainAnswers;
  const answer = answers[draw.choice % answers.length] ?? new Error("no answer");
  m.step(answer);
  h.network.wallet?.resolve(answer);
  await flush();
  return `the commit answers ${nameOf(answer)}`;
}

/**
 * One of the answers the page awaits: the account read lands or fails, a preview build or
 * the attempt's own answers, the wallet signs or declines, the commit steps. Which one is
 * drawn when it runs: drawn up front, most would find nothing to answer.
 */
async function answerOne(m: Model, h: Harness, draw: Draw): Promise<string> {
  const read = m.liveRead;
  const builds = m.builds.flatMap((call, index) => (call.live ? [index] : []));
  const waiting: Array<{ kind: "read" | "build" | "commit"; index: number }> = [
    ...(read === undefined ? [] : [{ kind: "read" as const, index: read }]),
    ...builds.map((index) => ({ kind: "build" as const, index })),
    ...(m.phase === "signing" || m.phase === "confirming"
      ? [{ kind: "commit" as const, index: 0 }]
      : []),
  ];
  const next = waiting[draw.which % waiting.length];
  if (next === undefined) {
    return "nothing to answer";
  }
  if (next.kind === "read") {
    return answerRead(m, h, next.index, draw);
  }
  if (next.kind === "build") {
    return answerBuild(m, h, next.index, draw);
  }
  return answerCommit(m, h, draw);
}

/** Typed amounts, the valid ones twice as likely: an attempt needs one. */
const textArbitrary = fc.oneof(
  { arbitrary: fc.constantFrom("", "1", "1.5"), weight: 2 },
  { arbitrary: fc.constantFrom(...Object.keys(texts)), weight: 1 },
);

const typeCommand = textArbitrary.map(
  (text) =>
    new Command(
      `type ${JSON.stringify(text)}`,
      (m) => !m.isFrozen,
      async (m, h) => {
        m.type(text);
        await inAct(() => {
          h.setText()(text);
        });
        await flush();
        return `type ${JSON.stringify(text)}`;
      },
    ),
);

const answerCommand = fc
  .record({
    which: fc.nat(),
    choice: fc.oneof({ arbitrary: fc.constant(0), weight: 2 }, fc.nat()),
    fails: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, fc.constant(true)),
    spec: fc.record({ collectable: fc.boolean(), converting: fc.nat(4) }),
    readyIn: fc.constantFrom(-minute, 3 * minute),
  })
  .map(
    (draw) =>
      new Command(
        "an answer",
        (m) =>
          m.liveRead !== undefined ||
          m.builds.some((call) => call.live) ||
          m.phase === "signing" ||
          m.phase === "confirming",
        async (m, h) => answerOne(m, h, draw),
      ),
  );

const settleCommand = new Command(
  "settle",
  () => true,
  async (m) => {
    m.advance(settleMs);
    await flush(settleMs);
    return "settle";
  },
);

const waitCommand = new Command(
  "wait a minute",
  (m) => m.clock - m.start < waitBudgetMs,
  async (m) => {
    m.advance(minute);
    await flush(minute);
    return "wait a minute";
  },
);

const retryCommand = new Command(
  "retry the account read",
  (m) => m.state === undefined && m.stateError,
  async (m, h) => {
    if (m.read === undefined) {
      m.startRead();
    }
    await inAct(() => {
      h.layout().onAction?.();
    });
    await flush();
    return "retry the account read";
  },
);

const lateCommand = new Command(
  "a cancelled read or build lands late",
  (m) => m.lateCalls(m.reads).length + m.lateCalls(m.builds).length > 0,
  async (m, h) => {
    for (const index of m.lateCalls(m.reads)) {
      h.network.reads[index]?.resolve(
        m.landedState({ collectable: true, converting: 1 }),
      );
      m.dropLate("reads", index);
    }
    for (const index of m.lateCalls(m.builds)) {
      h.network.builds[index]?.resolve({ ok: false, reason: "inputs-pending" });
      m.dropLate("builds", index);
    }
    await flush();
    return "a cancelled read or build lands late";
  },
);

const clickCommand = new Command(
  "click",
  (m) => {
    // Only where the docs settle whether the button is live.
    const [view, ...others] = expectedViews(m);
    return m.state !== undefined && others.length === 0 && view?.disabled === false;
  },
  async (m, h) => {
    m.click();
    await inAct(() => {
      h.layout().onAction?.();
    });
    await flush();
    return "click";
  },
);

// Answers and clicks come most often: an attempt reaches its commit only through several.
const commands = fc.oneof(
  { arbitrary: typeCommand, weight: 3 },
  { arbitrary: fc.constant(settleCommand), weight: 3 },
  { arbitrary: fc.constant(waitCommand), weight: 1 },
  { arbitrary: answerCommand, weight: 10 },
  { arbitrary: fc.constant(retryCommand), weight: 1 },
  { arbitrary: fc.constant(lateCommand), weight: 1 },
  { arbitrary: fc.constant(clickCommand), weight: 4 },
);

/** Renders the page and its action section, the SDK answering only when told. */
async function setup(isCkb2Udt: boolean, text: string): Promise<Harness> {
  const config = walletConfig();
  const network = new Network();
  vi.mocked(ickb.readState).mockImplementation(async () => network.readState());
  vi.mocked(ickb.buildConversionTransaction).mockImplementation(async () =>
    network.build(),
  );
  vi.spyOn(ickb, "commitTransaction").mockImplementation(() => network.commit());
  transactMock.transact.mockImplementation(transact);
  const noop = (): void => undefined;
  let setText: (text: string) => void = noop;
  const { result, rerender, unmount } = await renderHook(
    (initial: string) => {
      const [current, set] = useState(initial);
      setText = set;
      const page = App({
        walletConfig: config,
        walletName: "JoyID",
        openWallet: noop,
        isCkb2Udt,
        setIsCkb2Udt: noop,
        text: current,
        setText: set,
      });
      // The page leaves its sections unrendered: the action's runs here, beside it.
      const { action } = elementProps<{ action: ReactElement<ActionProps> }>(page);
      return elementProps<LayoutProps>(Action(action.props));
    },
    text,
    { queryClient },
  );
  await flush();
  return {
    network,
    setText: () => setText,
    layout: () => result.current,
    rerender: async () => rerender(text),
    unmount,
  };
}

const seedText = process.env["VITEST_FC_SEED"];

it("shows what the documented rules say after any sequence of user and network events", async () => {
  vi.useFakeTimers();
  // Thrown builds and failed reads are logged; the status shows fixed words.
  const log = vi.spyOn(console, "error").mockReturnValue();
  const property = fc.asyncProperty(
    fc.boolean(),
    fc.constantFrom(...Object.keys(texts)),
    fc.commands([commands], { maxCommands: 40, size: "max" }),
    async (isCkb2Udt, text, sequence) => {
      queryClient.clear();
      vi.mocked(ickb.readState).mockClear();
      vi.mocked(ickb.buildConversionTransaction).mockClear();
      const real = await setup(isCkb2Udt, text);
      const model = new Model(isCkb2Udt, text, Date.now());
      try {
        await fc.asyncModelRun(() => ({ model, real }), sequence);
      } finally {
        await real.unmount();
        // An attempt or a retry still waiting runs on once the cache drops its query: it
        // must reach this run's doubles, not the next run's, and leave no timer behind.
        queryClient.clear();
        await flush();
        vi.clearAllTimers();
        vi.mocked(ickb.commitTransaction).mockRestore();
      }
    },
  );
  // Forty runs of up to forty events take 1 to 3 s in the gate; a hundred of fifty overran
  // its 5 s test timeout under the parallel coverage run. Each revert the commit names
  // still fails on every seed tried.
  await expect(
    fc.assert(property, {
      numRuns: 40,
      ...(seedText === undefined ? {} : { seed: Number(seedText) }),
    }),
  ).resolves.toBeUndefined();
  log.mockRestore();
});
