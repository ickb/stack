import type { ickb as Sdk } from "@ickb/sdk";
import { byte32FromByte } from "@ickb/testkit";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeTxInfo } from "../action/fixtures/transaction.ts";
import { elementProps } from "../support/react.ts";
import { inAct, renderHook } from "../support/renderHook.ts";
import { actionProps, l1State, quoteState, walletConfig } from "./fixtures/data.ts";
import { transactMock } from "./fixtures/environment.ts";
import {
  Action,
  App,
  CKB,
  ickb,
  queryClient,
  type ActionLayout,
  type Dashboard,
  type Form,
} from "./fixtures/modules.ts";

type ActionProps = Parameters<typeof Action>[0];
type AppProps = Parameters<typeof App>[0];
type LayoutProps = Parameters<typeof ActionLayout>[0];
type FormProps = Parameters<typeof Form>[0];
type DashboardProps = Parameters<typeof Dashboard>[0];

const requestConversion = "request conversion";

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(ickb.readState).mockResolvedValue(l1State());
});

describe("hook-based app and action state", () => {
  registerAppStateTests();
  registerActionPreviewTests();
  registerActionAlternativeTests();
  registerActionAttemptTests();
  registerWalletViewTests();
});

function registerAppStateTests(): void {
  it("reads the account, polls it every minute, and quotes the form at its ratio", async () => {
    const loadedState = l1State();
    const read = Promise.withResolvers<Sdk.State>();
    vi.mocked(ickb.readState)
      .mockReturnValueOnce(read.promise)
      .mockResolvedValue(loadedState);
    const props = appProps({ isCkb2Udt: false, text: "2", quoteState: quoteState() });
    const { result, unmount } = await renderApp(props);
    // Until the account is read the live quote prices the form.
    expect(formOf(result.current).exchangeRatio).toBe(props.quoteState?.exchangeRatio);
    read.resolve(loadedState);
    await flush();
    const page = result.current;

    expect(ickb.readState).toHaveBeenCalledExactlyOnceWith(props.walletConfig.signer);
    expect(formOf(page)).toMatchObject({ isCkb2Udt: false, state: loadedState });
    // The wallet's own sampled ratio quotes the form once the account state is in.
    expect(formOf(page).exchangeRatio).toBe(loadedState.exchangeRatio);
    expect(chartOf(page).amount).toBe(2n * CKB);
    expect(actionOf(page)).toMatchObject({
      isCkb2Udt: false,
      amount: 2n * CKB,
      l1State: loadedState,
      isStateFetching: false,
      stateError: null,
    });
    const { stateUpdatedAt } = actionOf(page);
    await flush(60_000);
    expect(ickb.readState).toHaveBeenCalledTimes(2);
    // Each read gets its own preview.
    expect(actionOf(result.current).stateUpdatedAt).toBeGreaterThan(stateUpdatedAt);
    actionOf(result.current).retryState();
    await flush();
    expect(ickb.readState).toHaveBeenCalledTimes(3);

    const { formReset, refreshState } = await startedAttempt(result.current);
    formReset("");
    expect(props.setText).toHaveBeenCalledWith("");
    await expect(refreshState()).resolves.toBe(loadedState);
    expect(ickb.readState).toHaveBeenCalledTimes(4);
    await unmount();
  });

  it("follows the draft in the same render, before any account data or quote", async () => {
    vi.mocked(ickb.readState).mockReturnValue(Promise.withResolvers<Sdk.State>().promise);
    const { result, unmount } = await renderApp(appProps({ text: "1e2" }));

    expect(formOf(result.current).exchangeRatio).toBeUndefined();
    // An invalid amount reaches no action; the chart shows its smallest.
    expect(actionOf(result.current)).toMatchObject({
      amount: undefined,
      amountError: "Enter a decimal amount with up to 8 decimal places",
      l1State: undefined,
      isStateFetching: true,
    });
    expect(chartOf(result.current).amount).toBe(0n);
    await unmount();
  });

  it("refuses a failed refresh, though the last good read stays on screen", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    const failure = new Error("RPC down");
    const lastGood = l1State();
    vi.mocked(ickb.readState).mockResolvedValueOnce(lastGood).mockRejectedValue(failure);
    const { result, unmount } = await renderApp(appProps());
    await flush();
    const { refreshState } = await startedAttempt(result.current);

    const refreshed = refreshState();
    // The read's two retries wait one second, then two.
    await flush(3_000);
    await expect(refreshed).resolves.toBeUndefined();
    expect(actionOf(result.current).l1State).toBe(lastGood);
    expect(log).toHaveBeenCalledWith(failure);
    log.mockRestore();
    await unmount();
  });
}

function registerActionPreviewTests(): void {
  it("renders Action for missing, errored, and valid preview state", async () => {
    const retryState = vi.fn<() => void>();
    const loading = await renderAction({
      ...actionProps(),
      l1State: undefined,
      isStateFetching: true,
      stateError: null,
      retryState,
    });
    expect(layout(loading.result.current)).toMatchObject({
      action: requestConversion,
      disabled: true,
      isDone: false,
      message: "Loading iCKB data...",
    });
    await loading.unmount();

    const errored = await renderAction({
      ...actionProps(),
      l1State: undefined,
      stateError: new Error("RPC down"),
      retryState,
    });
    expect(layout(errored.result.current)).toMatchObject({
      action: "Retry",
      isDone: true,
      message: "⚠\u{FE0E} Unable to load iCKB data",
    });
    layout(errored.result.current).onAction?.();
    expect(retryState).toHaveBeenCalledTimes(1);
    expect(retryState).toHaveBeenCalledWith();
    await errored.unmount();
    // Without wallet data there is nothing to build a preview from.
    expect(ickb.buildConversionTransaction).not.toHaveBeenCalled();

    building(activeTxInfo());
    const onAction = vi.fn<() => void>();
    const readyProps = { ...actionProps(), onAction };
    const ready = await renderAction(readyProps);
    await flush();
    const props = layout(ready.result.current);
    expect(ickb.buildConversionTransaction).toHaveBeenCalledExactlyOnceWith(
      readyProps.walletConfig.signer,
      readyProps.l1State,
      "ckb-to-ickb",
      CKB,
    );
    expect(props.disabled).toBe(false);
    expect(props.isDone).toBe(true);
    expect(props.fee).toBe("0.00000001 CKB");

    await click(props);
    expect(onAction).toHaveBeenCalledTimes(1);
    await ready.unmount();

    const refreshing = await actionLayout({ ...actionProps(), isStateFetching: true });
    expect(refreshing.disabled).toBe(true);
    expect(refreshing.isDone).toBe(false);

    // Nothing to collect at an amount reads as no request for that amount.
    building({ ok: false, reason: "nothing-to-collect" });
    await expect(actionLayout(actionProps())).resolves.toMatchObject({
      disabled: true,
      message: "No conversion request available for this amount",
    });
  });

  it("shows a preview whose build throws as unavailable, logged once, not retried", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    const failure = new Error("planner failed");
    vi.mocked(ickb.buildConversionTransaction).mockRejectedValue(failure);

    await expect(actionLayout(actionProps())).resolves.toMatchObject({
      disabled: true,
      fee: "...",
      message: "⚠\u{FE0E} Preview unavailable",
    });
    expect(ickb.buildConversionTransaction).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledExactlyOnceWith(failure);
    log.mockRestore();
  });

  it("prepares a preview while the amount settles, rather than calling it unavailable", async () => {
    building(activeTxInfo());
    const props = { ...actionProps(), amount: undefined };
    const { result, rerender, unmount } = await renderAction(props);

    // A Max press: the typed amount is there, its preview not asked for yet.
    await rerender({ ...props, amount: 2n * CKB });
    expect(layout(result.current).message).toBe("Preparing preview...");
    await flush(300);
    expect(layout(result.current).message).toMatch(/^Part converts at a fixed time/u);
    // The preview shown is the previous amount's until the new one settles: nothing to sign.
    await rerender({ ...props, amount: 3n * CKB });
    expect(layout(result.current)).toMatchObject({
      message: "Preparing preview...",
      disabled: true,
    });
    // An unfinished amount requests nothing, though the last preview is still shown.
    await rerender({ ...props, amount: undefined });
    expect(layout(result.current).disabled).toBe(true);
    await unmount();
  });

  it("builds the preview once typing settles, and again for each account read", async () => {
    building(activeTxInfo());
    const props = actionProps();
    const { rerender, unmount } = await renderAction(props);
    const builds = (): unknown[][] =>
      vi.mocked(ickb.buildConversionTransaction).mock.calls.map((call) => call.slice(2));
    await flush();

    expect(builds()).toEqual([["ckb-to-ickb", CKB]]);
    await rerender({ ...props, amount: 2n * CKB });
    await flush(200);
    await rerender({ ...props, amount: 3n * CKB });
    await flush(200);
    // The second edit restarted the wait, so the first edit never builds a preview.
    expect(builds()).toHaveLength(1);
    await flush(100);
    expect(builds().at(-1)).toEqual(["ckb-to-ickb", 3n * CKB]);
    await rerender({ ...props, amount: 3n * CKB, stateUpdatedAt: 2 });
    await flush();
    expect(builds()).toEqual([
      ["ckb-to-ickb", CKB],
      ["ckb-to-ickb", 3n * CKB],
      ["ckb-to-ickb", 3n * CKB],
    ]);
    await rerender({ ...props, amount: 3n * CKB, stateUpdatedAt: 2, isCkb2Udt: false });
    await flush(300);
    expect(builds().at(-1)).toEqual(["ickb-to-ckb", 3n * CKB]);
    await unmount();
  });
}

function registerActionAlternativeTests(): void {
  it("renders collect, intermediate, and converting action alternatives", async () => {
    building({
      ok: true,
      tx: activeTxInfo().tx,
      networkFee: 7n,
      conversionKind: "collect-only",
    });
    const collected = {
      txHash: byte32FromByte("30"),
      direction: "ckb-to-ickb" as const,
      amount: CKB,
      progress: 1,
      createdAt: new Date(0),
      collectable: "all" as const,
    };
    const collect = await actionLayout({
      ...actionProps(),
      amount: 0n,
      l1State: { ...l1State(), hasCollectable: true, positions: [collected] },
    });
    expect(collect.action).toBe("collect converted funds");
    expect(collect.disabled).toBe(false);
    // A collection costs its network fee alone, and nothing is left converting.
    expect(collect.fee).toBe("0.00000007 CKB");
    expect(collect.maturity).toBe("collectable");

    // Nothing to sign, something converting: the positions' date still shows; without
    // either, it waits. Dates count from the clock, here at zero.
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    const convertingState = {
      ...l1State(),
      ckbConverting: CKB,
      positions: [
        {
          txHash: byte32FromByte("31"),
          direction: "ickb-to-ckb" as const,
          amount: CKB,
          progress: 0.5,
          createdAt: new Date(0),
          collectable: "none" as const,
          readyAt: new Date(180_000),
          isLate: false,
        },
      ],
    };
    building({ ok: false, reason: "nothing-to-collect" });
    const converting = await actionLayout({
      ...actionProps(),
      amount: 0n,
      l1State: convertingState,
    });
    expect(converting.disabled).toBe(true);
    expect(converting.maturity).toBe("in 3 minutes");
    expect(converting.fee).toBe("...");
    // A conversion due sooner than what is converting shows the later date: everything.
    building(activeTxInfo("11", { readyAt: new Date(60_000) }));
    const sooner = await actionLayout({ ...actionProps(), l1State: convertingState });
    expect(sooner.maturity).toBe("in 3 minutes");
    now.mockRestore();
    building({ ok: false, reason: "nothing-to-collect" });
    const idle = await actionLayout({ ...actionProps(), amount: 0n });
    expect(idle.maturity).toBe("...");
    // A preview still building dates nothing yet.
    vi.mocked(ickb.buildConversionTransaction).mockReturnValue(
      Promise.withResolvers<Sdk.ConversionTransactionResult>().promise,
    );
    const loading = await actionLayout({
      ...actionProps(),
      amount: 0n,
      l1State: { ...l1State(), ckbConverting: CKB },
    });
    expect(loading.maturity).toBe("...");

    vi.mocked(ickb.buildConversionTransaction).mockClear();
    const unfinished = await actionLayout({
      ...actionProps(),
      amount: undefined,
      amountError: "",
    });
    expect(unfinished.action).toBe(requestConversion);
    expect(unfinished.disabled).toBe(true);
    expect(unfinished.message).toBe("Finish entering the amount.");
    expect(ickb.buildConversionTransaction).not.toHaveBeenCalled();
  });
}

function registerActionAttemptTests(): void {
  it("starts the session's attempt on the drafted amount, and none on an unfinished one", async () => {
    const app = await renderApp(appProps({ isCkb2Udt: false, text: "2" }));
    const params = await startedAttempt(app.result.current);

    expect(params).toMatchObject({ isCkb2Udt: false, amount: 2n * CKB });
    expect(params.walletConfig).toBe(actionOf(app.result.current).walletConfig);
    await app.unmount();

    const unfinished = await renderApp(appProps({ text: "." }));
    actionOf(unfinished.result.current).onAction();
    expect(transactMock.transact).toHaveBeenCalledTimes(1);
    await unfinished.unmount();
  });

  it("lets no read or build in flight at the click land during the attempt", async () => {
    const shown = l1State();
    vi.mocked(ickb.readState).mockResolvedValueOnce(shown);
    const app = await renderApp(appProps());
    await flush();
    // A poll and a preview build are both under way when the user clicks.
    const read = Promise.withResolvers<Sdk.State>();
    vi.mocked(ickb.readState).mockReturnValueOnce(read.promise);
    await flush(60_000);
    const build = Promise.withResolvers<Sdk.ConversionTransactionResult>();
    vi.mocked(ickb.buildConversionTransaction).mockReturnValueOnce(build.promise);
    const action = await renderAction(actionOf(app.result.current));
    await flush();
    expect(ickb.buildConversionTransaction).toHaveBeenCalledTimes(1);
    // Reads beyond the wallet's, such as the quote, run on.
    const quote = Promise.withResolvers<number>();
    const otherRead = queryClient.query({
      queryKey: ["quote"],
      queryFn: async () => quote.promise,
    });

    const params = await startedAttempt(app.result.current);
    await inAct(() => {
      params.update({ phase: "preparing" });
    });
    await action.rerender(actionOf(app.result.current));
    read.resolve({ ...l1State(), apyPercent: 9 });
    build.resolve(activeTxInfo());
    quote.resolve(1);
    await flush();
    await expect(otherRead).resolves.toBe(1);

    expect(actionOf(app.result.current).l1State).toBe(shown);
    expect(layout(action.result.current).fee).toBe("...");
    await action.unmount();
    await app.unmount();
  });

  it("holds the draft and the account read from the click to the last step", async () => {
    const props = appProps();
    const app = await renderApp(props);
    await flush();
    const params = await startedAttempt(app.result.current);
    const view = (): ReactElement => app.result.current;

    await inAct(() => {
      params.update({ phase: "preparing" });
    });
    expect(formOf(view()).isFrozen).toBe(true);
    expect(elementProps<DashboardProps>(slot(view(), "header")).disabled).toBe(true);
    // No poll while the attempt holds the account read.
    await flush(120_000);
    expect(ickb.readState).toHaveBeenCalledTimes(1);

    const preview = activeTxInfo();
    await inAct(() => {
      params.update({
        frozenPreview: preview,
        phase: "confirming",
        message: "Transaction sent. Waiting for network confirmation...",
      });
    });
    expect(actionOf(view()).attempt).toMatchObject({
      phase: "confirming",
      message: "Transaction sent. Waiting for network confirmation...",
      failure: "",
      confirmation: "",
      frozenPreview: preview,
    });

    // The last step releases the preview and ends the attempt; only then does the form thaw.
    await inAct(() => {
      params.update({
        failure: "Transaction rejected: dead input. Hash: 0xab",
        frozenPreview: undefined,
      });
    });
    expect(formOf(view()).isFrozen).toBe(true);
    await inAct(() => {
      params.update({ phase: "idle" });
    });
    expect(formOf(view()).isFrozen).toBe(false);
    // The held read is stale by now: the account is read again at once.
    await flush();
    expect(ickb.readState).toHaveBeenCalledTimes(2);
    expect(actionOf(view()).attempt.failure).toBe(
      "Transaction rejected: dead input. Hash: 0xab",
    );
    // The failure belongs to the draft it was built for: an edit clears it.
    await app.rerender({ ...props, text: "2" });
    expect(actionOf(view()).attempt.failure).toBe("");

    // A confirmation belongs to the draft the reset leaves: it stays until an edit.
    const confirmation = "Transaction confirmed. Hash: 0xab";
    // The parent's text and the confirmation change in one batch; here the text first.
    await app.rerender({ ...props, text: "" });
    await inAct(() => {
      params.formReset(confirmation);
    });
    expect(props.setText).toHaveBeenLastCalledWith("");
    expect(actionOf(view()).attempt).toMatchObject({ failure: "", confirmation });
    await app.rerender({ ...props, text: "3" });
    expect(actionOf(view()).attempt.confirmation).toBe("");
    // A new attempt clears it too, from the draft the confirmation is kept for.
    await app.rerender({ ...props, text: "" });
    await inAct(() => {
      params.formReset(confirmation);
    });
    const next = await startedAttempt(view());
    expect(actionOf(view()).attempt.confirmation).toBe(confirmation);
    await inAct(() => {
      next.update({ failure: "", confirmation: "" });
    });
    expect(actionOf(view()).attempt.confirmation).toBe("");
    await app.unmount();
  });

  it("renders the session's attempt: preparing, signing, confirming, then a failure", async () => {
    building(activeTxInfo());
    const preview = {
      ...activeTxInfo(),
      networkFee: 9n,
      // Fee shows the sum of both.
      conversionFee: 30n,
      readyAt: new Date(120_001),
      conversionKind: "direct-plus-order" as const,
    };
    const props = actionProps();

    const preparing = await actionLayout({
      ...props,
      attempt: { ...props.attempt, phase: "preparing", message: "Refreshing..." },
    });
    expect(preparing).toMatchObject({
      disabled: true,
      isDone: false,
      message: "Refreshing...",
    });

    const signing = await actionLayout({
      ...props,
      attempt: { ...props.attempt, phase: "signing", frozenPreview: preview },
    });
    expect(signing).toMatchObject({
      action: "Waiting for signature...",
      disabled: true,
      isDone: false,
    });

    const retrying = "Transaction sent. Retrying network confirmation...";
    vi.mocked(ickb.buildConversionTransaction).mockClear();
    // Dates count from the clock, here at zero.
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    const confirming = await actionLayout({
      ...props,
      attempt: {
        phase: "confirming",
        message: retrying,
        failure: "",
        confirmation: "",
        frozenPreview: preview,
      },
    });
    now.mockRestore();
    expect(confirming).toMatchObject({
      action: "Confirming...",
      disabled: true,
      isDone: false,
      message: retrying,
      fee: "0.00000039 CKB",
      maturity: "in 3 minutes",
    });
    // The attempt's preview is held: no other is built under it.
    expect(ickb.buildConversionTransaction).not.toHaveBeenCalled();

    // After the last step the form is free; the confirmation stays, its hash linked.
    const confirmedHash = byte32FromByte("cd");
    const confirmed = await actionLayout({
      ...props,
      attempt: {
        ...props.attempt,
        confirmation: `Transaction confirmed. Hash: ${confirmedHash}`,
      },
    });
    expect(confirmed).toMatchObject({ action: requestConversion, disabled: false });
    const confirmedMarkup = renderToStaticMarkup(<>{confirmed.message}</>);
    expect(confirmedMarkup).toMatch(/^Transaction confirmed\. Hash: <a /u);
    expect(confirmedMarkup).toContain(
      `href="https://testnet.explorer.nervos.org/transaction/${confirmedHash}"`,
    );

    const failure = "Transaction rejected: dead input. Hash: 0xab";
    const failed = await actionLayout({
      ...props,
      attempt: { ...props.attempt, failure },
    });
    expect(failed).toMatchObject({
      action: requestConversion,
      disabled: false,
      message: `⚠\u{FE0E} ${failure}`,
    });

    // Only the hash a final outcome ends on links, to the explorer of the wallet's chain.
    const txHash = byte32FromByte("1a");
    const link = `<a href="https://testnet.explorer.nervos.org/transaction/${txHash}" target="_blank" rel="noopener noreferrer" class="break-all text-ickb-action hover:opacity-80">${txHash} ↗\u{FE0E}</a>`;
    const outPoint = `Resolve failed Dead(OutPoint(${txHash}${"00".repeat(4)}))`;
    const cases: Array<[string, string]> = [
      [`dead input. Hash: ${txHash}`, `dead input. Hash: ${link}`],
      [`${outPoint}. Hash: ${txHash}`, `${outPoint}. Hash: ${link}`],
      [`dead input ${txHash}`, `dead input ${txHash}`],
      [`Hash: ${txHash}.`, `Hash: ${txHash}.`],
      [`Hash: ${txHash}00`, `Hash: ${txHash}00`],
    ];
    for (const [status, markup] of cases) {
      const linked = await actionLayout({
        ...props,
        attempt: { ...props.attempt, failure: status },
      });
      expect(renderToStaticMarkup(<>{linked.message}</>)).toBe(`⚠\u{FE0E} ${markup}`);
    }
  });
}

function registerWalletViewTests(): void {
  it("lays out the page from the session, the form with balances once they load", async () => {
    const read = Promise.withResolvers<Sdk.State>();
    vi.mocked(ickb.readState).mockReturnValue(read.promise);
    const props = appProps();
    const { result, unmount } = await renderApp(props);

    expect(formOf(result.current).state).toBeUndefined();
    // The form and the header run on the page's own draft and wallet.
    expect(formOf(result.current)).toMatchObject({
      isCkb2Udt: true,
      text: "1",
      setText: props.setText,
      isFrozen: false,
    });
    expect(elementProps<DashboardProps>(slot(result.current, "header"))).toMatchObject({
      walletName: "JoyID",
      openWallet: props.openWallet,
      disabled: false,
    });

    read.resolve({ ...l1State(), apyPercent: 9 });
    await flush();
    expect(formOf(result.current).state).toMatchObject({
      ckbNative: 3n * CKB,
      ickbNative: 2n * CKB,
    });
    await unmount();
  });
}

function appProps(overrides: Partial<AppProps> = {}): AppProps & {
  setText: ReturnType<typeof vi.fn<(value: string) => void>>;
} {
  return {
    walletConfig: walletConfig(),
    walletName: "JoyID",
    openWallet: vi.fn<() => void>(),
    isCkb2Udt: true,
    setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
    text: "1",
    ...overrides,
    setText: vi.fn<(value: string) => void>(),
  };
}

/** Every build from here on returns `result`. */
function building(result: Sdk.ConversionTransactionResult): void {
  vi.mocked(ickb.buildConversionTransaction).mockResolvedValue(result);
}

/** Runs the fake clock `ms` ahead, then lets what it started settle and render. */
async function flush(ms = 0): Promise<void> {
  await inAct(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderApp(
  props: AppProps,
): ReturnType<typeof renderHook<AppProps, ReactElement>> {
  return renderHook((current: AppProps) => App(current), props, { queryClient });
}

async function renderAction(
  props: ActionProps,
): ReturnType<typeof renderHook<ActionProps, ReactElement>> {
  return renderHook((current: ActionProps) => Action(current), props, { queryClient });
}

/** The layout an Action settles on, unmounted again once read, its preview forgotten. */
async function actionLayout(props: ActionProps): Promise<LayoutProps> {
  const { result, unmount } = await renderAction(props);
  await flush();
  const rendered = layout(result.current);
  await unmount();
  queryClient.clear();
  return rendered;
}

function layout(element: ReactElement): LayoutProps {
  return elementProps<LayoutProps>(element);
}

/** Presses the action and lets the attempt it starts run to its next wait. */
async function click(rendered: LayoutProps): Promise<void> {
  await inAct(() => {
    rendered.onAction?.();
  });
  await flush();
}

/** What the page shows in one of its sections. */
function slot(
  page: ReactElement,
  name: "header" | "form" | "action" | "chart",
): ReactElement {
  return elementProps<Record<typeof name, ReactElement>>(page)[name];
}

function actionOf(page: ReactElement): ActionProps {
  return elementProps<ActionProps>(slot(page, "action"));
}

function formOf(page: ReactElement): FormProps {
  return elementProps<FormProps>(slot(page, "form"));
}

function chartOf(page: ReactElement): { amount: bigint } {
  return elementProps<{ amount: bigint }>(slot(page, "chart"));
}

/** Presses the session's action and returns what it handed `transact`. */
async function startedAttempt(
  page: ReactElement,
): Promise<Parameters<typeof transactMock.transact>[0]> {
  await inAct(() => {
    actionOf(page).onAction();
  });
  const params = transactMock.transact.mock.calls.at(-1)?.[0];
  if (params === undefined) {
    throw new Error("transact was not called");
  }
  return params;
}
