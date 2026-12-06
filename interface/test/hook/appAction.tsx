import { byte32FromByte } from "@ickb/testkit";
import { skipToken } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { activeTxInfo } from "../action/fixtures/transaction.ts";
import { elementProps, findElements, firstElement } from "../support/react.ts";
import { inAct, renderHook, settle } from "../support/renderHook.ts";
import {
  actionProps,
  l1State,
  nothingToSign,
  quoteState,
  walletConfig,
} from "./fixtures/data.ts";
import {
  queryFnOf,
  queryMock,
  transactMock,
  txPreviewQueryOptions,
} from "./fixtures/environment.ts";
import {
  Action,
  App,
  CKB,
  Dashboard,
  Form,
  WalletAppView,
  type ActionLayout,
} from "./fixtures/modules.ts";

type ActionProps = Parameters<typeof Action>[0];
type AppProps = Parameters<typeof App>[0];
type LayoutProps = Parameters<typeof ActionLayout>[0];
type ViewProps = Parameters<typeof WalletAppView>[0];

const requestConversion = "request conversion";

describe("hook-based app and action state", () => {
  registerAppStateTests();
  registerActionPreviewTests();
  registerActionAlternativeTests();
  registerActionAttemptTests();
  registerWalletViewTests();
});

function registerAppStateTests(): void {
  it("builds App state and action params from wallet state", async () => {
    const loadedState = l1State();
    const refetch = vi.fn(async () => {
      await Promise.resolve();
      return { data: loadedState, error: null };
    });
    queryMock.result = { data: loadedState, error: null, isFetching: false, refetch };
    const props = appProps({ isCkb2Udt: false, text: "2", quoteState: quoteState() });
    const { result, rerender, unmount } = await renderApp(props);
    const view = elementProps<ViewProps>(result.current);

    // The account query runs from the first render: nothing is frozen yet.
    expect(queryMock.options).toMatchObject({ enabled: true });
    view.actionParams.retryState();
    const { formReset, refreshState } = await startedAttempt(view);
    formReset("");
    const refreshedState = await refreshState();

    expect(view.isCkb2Udt).toBe(false);
    expect(view.amount).toBe(2n * CKB);
    expect(view.exchangeRatio).toBe(loadedState.exchangeRatio);
    expect(props.setText).toHaveBeenCalledWith("");
    expect(refreshedState).toBe(loadedState);
    // The retry, the attempt's own refresh, and the one called here.
    expect(refetch).toHaveBeenCalledTimes(3);

    // Without wallet data or a quote there is no ratio to quote the form at.
    queryMock.result = { data: undefined, error: null, isFetching: true, refetch };
    await rerender(appProps({ text: "" }));
    expect(elementProps<ViewProps>(result.current).exchangeRatio).toBeUndefined();
    await unmount();
  });

  it("refuses failed or missing fresh wallet data, the last good data included", async () => {
    for (const refetched of [
      { data: l1State(), error: new Error("RPC down") },
      { data: undefined, error: null },
    ]) {
      queryMock.result = {
        data: l1State(),
        error: null,
        isFetching: false,
        refetch: vi.fn(async () => {
          await Promise.resolve();
          return refetched;
        }),
      };
      const { result, unmount } = await renderApp(appProps());
      const { refreshState } = await startedAttempt(
        elementProps<ViewProps>(result.current),
      );

      await expect(refreshState()).resolves.toBeUndefined();
      await unmount();
    }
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
    // Without wallet data the preview query is parked.
    expect(txPreviewQueryOptions().queryFn).toBe(skipToken);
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

    queryMock.result = { data: activeTxInfo(), isFetching: false };
    const onAction = vi.fn<() => void>();
    const ready = await renderAction({ ...actionProps(), onAction, l1State: l1State() });
    const props = layout(ready.result.current);
    await expect(queryFnOf(txPreviewQueryOptions())()).resolves.toBe(nothingToSign);
    // A failed build is shown, not retried: each one completes a real transaction.
    expect(txPreviewQueryOptions()).toMatchObject({ retry: false });
    expect(props.disabled).toBe(false);
    expect(props.isDone).toBe(true);
    expect(props.fee).toBe("0.00000001 CKB");

    await click(props);
    expect(onAction).toHaveBeenCalledTimes(1);
    await ready.unmount();

    const refreshing = await actionLayout({
      ...actionProps(),
      l1State: l1State(),
      isStateFetching: true,
    });
    expect(refreshing.disabled).toBe(true);
    expect(refreshing.isDone).toBe(false);

    queryMock.result = { data: undefined, isFetching: false };
    const empty = await renderAction({ ...actionProps(), l1State: l1State() });
    expect(layout(empty.result.current)).toMatchObject({
      disabled: true,
      message: "No conversion request available for this amount",
    });
    await empty.unmount();
  });

  it("prepares a preview while the amount settles, rather than calling it unavailable", async () => {
    vi.useFakeTimers();
    queryMock.result = { data: undefined, isFetching: false };
    const props = { ...actionProps(), amount: undefined, l1State: l1State() };
    const { result, rerender, unmount } = await renderAction(props);

    // A Max press: the typed amount is there, its preview not asked for yet.
    await rerender({ ...props, amount: 2n * CKB });
    expect(layout(result.current).message).toBe("Preparing preview...");
    // With a preview already shown, it stays until the next one, as the settle wait has it.
    queryMock.result = { data: activeTxInfo(), isFetching: false };
    await rerender({ ...props, amount: 3n * CKB });
    expect(layout(result.current).message).toMatch(/^Part converts at a fixed time/u);
    await unmount();
  });

  it("keys the preview by state and draft, following the amount once typing settles", async () => {
    vi.useFakeTimers();
    queryMock.result = { data: activeTxInfo(), isFetching: false };
    const props = { ...actionProps(), l1State: l1State() };
    const { rerender, unmount } = await renderAction(props);
    const key = (): readonly unknown[] => txPreviewQueryOptions().queryKey;
    const wait = async (ms: number): Promise<void> => {
      await inAct(() => {
        vi.advanceTimersByTime(ms);
      });
    };

    expect(key()).toEqual(expect.arrayContaining(["state-id", String(CKB)]));
    await rerender({ ...props, amount: 2n * CKB });
    await wait(200);
    await rerender({ ...props, amount: 3n * CKB });
    await wait(200);
    // The second edit restarted the wait, so the first edit never builds a preview.
    expect(key()).toContain(String(CKB));
    await wait(100);
    expect(key()).toContain(String(3n * CKB));
    await unmount();
  });
}

function registerActionAlternativeTests(): void {
  it("renders collect, intermediate, and reverse-direction action alternatives", async () => {
    queryMock.result = {
      data: {
        ok: true,
        tx: activeTxInfo().tx,
        networkFee: 7n,
        conversionKind: "collect-only",
      },
      isFetching: false,
    };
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
      hasConverting: true,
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
    queryMock.result = { data: nothingToSign, isFetching: false };
    const converting = await actionLayout({
      ...actionProps(),
      amount: 0n,
      l1State: convertingState,
    });
    expect(converting.disabled).toBe(true);
    expect(converting.maturity).toBe("in 3 minutes");
    expect(converting.fee).toBe("...");
    // A conversion due sooner than what is converting shows the later date: everything.
    queryMock.result = {
      data: activeTxInfo("11", { readyAt: new Date(60_000) }),
      isFetching: false,
    };
    const sooner = await actionLayout({ ...actionProps(), l1State: convertingState });
    expect(sooner.maturity).toBe("in 3 minutes");
    now.mockRestore();
    queryMock.result = { data: nothingToSign, isFetching: false };
    const idle = await actionLayout({ ...actionProps(), amount: 0n, l1State: l1State() });
    expect(idle.maturity).toBe("...");
    queryMock.result = { data: undefined, isFetching: true };
    const loading = await actionLayout({
      ...actionProps(),
      amount: 0n,
      l1State: { ...l1State(), hasConverting: true },
    });
    expect(loading.maturity).toBe("...");

    queryMock.result = { data: activeTxInfo(), isFetching: false };
    const intermediate = await renderAction({
      ...actionProps(),
      amount: undefined,
      amountError: "",
      l1State: l1State(),
    });
    const unfinished = layout(intermediate.result.current);
    expect(unfinished.action).toBe(requestConversion);
    expect(unfinished.disabled).toBe(true);
    expect(unfinished.message).toBe("Finish entering the amount.");
    expect(txPreviewQueryOptions().queryFn).toBe(skipToken);
    await intermediate.unmount();

    await actionLayout({ ...actionProps(), isCkb2Udt: false, l1State: l1State() });
    expect(txPreviewQueryOptions().enabled).toBe(true);
    expect(txPreviewQueryOptions().queryKey).toContain(false);
  });
}

function registerActionAttemptTests(): void {
  it("starts the session's attempt on the drafted amount, and none on an unfinished one", async () => {
    queryMock.result = { data: l1State(), error: null, isFetching: false };
    const app = await renderApp(appProps({ isCkb2Udt: false, text: "2" }));
    const params = await startedAttempt(elementProps<ViewProps>(app.result.current));

    expect(params).toMatchObject({ isCkb2Udt: false, amount: 2n * CKB });
    expect(params.walletConfig).toBe(
      elementProps<ViewProps>(app.result.current).walletConfig,
    );
    await app.unmount();

    const unfinished = await renderApp(appProps({ text: "." }));
    elementProps<ViewProps>(unfinished.result.current).actionParams.onAction();
    expect(transactMock.transact).toHaveBeenCalledTimes(1);
    await unfinished.unmount();
  });

  it("holds the draft and the account read from the click to the last step", async () => {
    queryMock.result = { data: l1State(), error: null, isFetching: false };
    const props = appProps();
    const app = await renderApp(props);
    const params = await startedAttempt(elementProps<ViewProps>(app.result.current));
    const view = (): ViewProps => elementProps<ViewProps>(app.result.current);

    await inAct(() => {
      params.setPhase("preparing");
    });
    expect(view().isFrozen).toBe(true);
    expect(queryMock.options).toMatchObject({ enabled: false });

    const preview = activeTxInfo();
    await inAct(() => {
      params.freezePreview(preview);
      params.setPhase("confirming");
      params.setMessage("Transaction sent. Waiting for network confirmation...");
    });
    expect(view().actionParams.attempt).toEqual({
      phase: "confirming",
      message: "Transaction sent. Waiting for network confirmation...",
      failure: "",
      confirmation: "",
      frozenPreview: preview,
    });

    // The last step releases the preview and ends the attempt; only then does the form thaw.
    await inAct(() => {
      params.setFailure("Transaction rejected: dead input. Hash: 0xab");
      params.freezePreview(undefined);
    });
    expect(view().isFrozen).toBe(true);
    await inAct(() => {
      params.setPhase("idle");
    });
    expect(view().isFrozen).toBe(false);
    expect(view().actionParams.attempt.failure).toBe(
      "Transaction rejected: dead input. Hash: 0xab",
    );
    // The failure belongs to the draft it was built for: an edit clears it.
    await app.rerender({ ...props, text: "2" });
    expect(view().actionParams.attempt.failure).toBe("");

    // A confirmation belongs to the draft the reset leaves: it stays until an edit.
    const confirmation = "Transaction confirmed. Hash: 0xab";
    // The parent's text and the confirmation change in one batch; here the text first.
    await app.rerender({ ...props, text: "" });
    await inAct(() => {
      params.formReset(confirmation);
    });
    expect(props.setText).toHaveBeenLastCalledWith("");
    expect(view().actionParams.attempt).toMatchObject({ failure: "", confirmation });
    await app.rerender({ ...props, text: "3" });
    expect(view().actionParams.attempt.confirmation).toBe("");
    // A new attempt clears it too, from the draft the confirmation is kept for.
    await app.rerender({ ...props, text: "" });
    await inAct(() => {
      params.formReset(confirmation);
    });
    const next = await startedAttempt(view());
    expect(view().actionParams.attempt.confirmation).toBe(confirmation);
    await inAct(() => {
      next.setFailure("");
    });
    expect(view().actionParams.attempt.confirmation).toBe("");
    await app.unmount();
  });

  it("renders the session's attempt: preparing, signing, confirming, then a failure", async () => {
    queryMock.result = { data: activeTxInfo(), isFetching: false };
    const preview = {
      ...activeTxInfo(),
      networkFee: 9n,
      // Fee shows the sum of both.
      conversionFee: 30n,
      readyAt: new Date(120_001),
      conversionKind: "direct-plus-order" as const,
    };
    const props = { ...actionProps(), l1State: l1State() };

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
    expect(txPreviewQueryOptions().enabled).toBe(false);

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
  it("renders WalletAppView with and without loaded balances", () => {
    const baseProps = {
      walletConfig: walletConfig(),
      walletName: "JoyID",
      openWallet: vi.fn<() => void>(),
      isCkb2Udt: true,
      setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
      text: "1",
      setText: vi.fn<(value: string) => void>(),
      exchangeRatio: quoteState().exchangeRatio,
      isFrozen: false,
      actionParams: actionProps(),
      amount: CKB,
    } satisfies Omit<ViewProps, "l1State">;

    const withoutBalances = WalletAppView({ ...baseProps, l1State: undefined });
    const withBalances = WalletAppView({ ...baseProps, l1State: l1State() });
    const frozen = WalletAppView({ ...baseProps, isFrozen: true, l1State: l1State() });
    const replacement = WalletAppView({
      ...baseProps,
      walletConfig: { ...baseProps.walletConfig },
      l1State: l1State(),
    });
    const formElements = findElements(withBalances, (element) => element.type === Form);

    expect(
      findElements(withoutBalances, (element) => element.type === Form),
    ).toHaveLength(1);
    expect(
      elementProps<Parameters<typeof Form>[0]>(firstElement(formElements)).state,
    ).toMatchObject({
      ckbNative: 3n * CKB,
      ickbNative: 2n * CKB,
    });
    // The form and the header run on the page's own draft and wallet.
    expect(elementProps<object>(firstElement(formElements))).toMatchObject({
      isCkb2Udt: true,
      text: "1",
      setText: baseProps.setText,
    });
    expect(
      elementProps<object>(
        firstElement(findElements(withBalances, (element) => element.type === Dashboard)),
      ),
    ).toMatchObject({ walletName: "JoyID", openWallet: baseProps.openWallet });
    const frozenDashboard = firstElement(
      findElements(frozen, (element) => element.type === Dashboard),
    );
    expect(elementProps<Parameters<typeof Dashboard>[0]>(frozenDashboard).disabled).toBe(
      true,
    );
    expect(
      firstElement(findElements(withBalances, (element) => element.type === Action)).key,
    ).not.toBe(
      firstElement(findElements(replacement, (element) => element.type === Action)).key,
    );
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

async function renderApp(
  props: AppProps,
): ReturnType<typeof renderHook<AppProps, ReactElement>> {
  return renderHook((current: AppProps) => App(current), props);
}

async function renderAction(
  props: ActionProps,
  options?: Parameters<typeof renderHook>[2],
): ReturnType<typeof renderHook<ActionProps, ReactElement>> {
  return renderHook((current: ActionProps) => Action(current), props, options);
}

/** The layout an Action renders on mount, unmounted again once read. */
async function actionLayout(props: ActionProps): Promise<LayoutProps> {
  const { result, unmount } = await renderAction(props);
  const rendered = layout(result.current);
  await unmount();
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
  await settle();
}

/** Presses the session's action and returns what it handed `transact`. */
async function startedAttempt(
  view: ViewProps,
): Promise<Parameters<typeof transactMock.transact>[0]> {
  await inAct(() => {
    view.actionParams.onAction();
  });
  const params = transactMock.transact.mock.calls.at(-1)?.[0];
  if (params === undefined) {
    throw new Error("transact was not called");
  }
  return params;
}
