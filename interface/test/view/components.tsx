import type { ReactElement, ReactNode } from "react";
import type { createPortal as reactCreatePortal } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { groupDigits } from "../../src/shared/figures.ts";
import {
  childElements,
  elementProps,
  findElement,
  findElements,
  firstElement,
  invokeElement,
} from "../support/react.ts";
import { balanceState } from "./fixtures/balances.ts";
import {
  ActionLayout,
  CKB,
  Dashboard,
  DisconnectedDashboard,
  Form,
  PendingDashboard,
  QuotePage,
  RateChart,
  SwitchingWalletNetwork,
  WalletPage,
} from "./fixtures/modules.ts";

vi.mock(import("react-dom"), () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- Component tests replace portals with inline children for static rendering.
  const createPortal = ((children: ReactNode): ReactNode =>
    children) as typeof reactCreatePortal;
  return { createPortal };
});

describe("view components", () => {
  it("renders action layout messages and progress states", () => {
    const onAction = vi.fn<() => void>();
    const markup = renderToStaticMarkup(
      <ActionLayout
        action="request conversion"
        disabled={false}
        isDone={false}
        onAction={onAction}
        message="Preview ready"
        fee="0.001 CKB"
        maturity="Ready"
      />,
    );

    expect(markup).toContain("request conversion");
    expect(markup).toContain("Preview ready");
    expect(markup).toContain("0.001 CKB");
    expect(markup).not.toContain("invisible");
    expect(markup).not.toContain("ickb-line-clamp-2");
    expect(markup).toContain("motion-reduce:animate-none");
    const idle = renderToStaticMarkup(
      <ActionLayout
        action="request conversion"
        disabled={true}
        isDone={true}
        message=""
        fee="..."
        maturity="..."
      />,
    );
    expect(idle).toContain("Status");
    // The layout itself, classes and progress timing, is pinned (docs/layout.md).
    expect({ markup, idle }).toMatchSnapshot("action layout markup");
  });

  it("renders connected and pending dashboards with network-specific links", () => {
    const openWallet = vi.fn<() => void>();
    const dashboard = Dashboard({
      walletConfig: dashboardWalletConfig(
        "testnet",
        "ckt1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhxqd5v3my",
      ),
      walletName: "Neuron",
      openWallet,
    });
    const walletButton = findElement(
      walletButtonOf(dashboard),
      (element) =>
        element.type === "button" &&
        elementProps<{ title?: string }>(element).title === "Neuron on Testnet",
    );

    elementProps<{ onClick: () => void }>(walletButton).onClick();
    expect(openWallet).toHaveBeenCalledTimes(1);
    expect(openWallet).toHaveBeenCalledWith();
    // The arrow carries its text-presentation selector, so it never renders as an emoji tile.
    expect(renderToStaticMarkup(dashboard)).toContain("ckt1qxy2kg...xqd5v3my ↗\u{FE0E}");
    // The wallet button is enabled unless the caller says otherwise.
    expect(renderToStaticMarkup(dashboard)).not.toContain('disabled=""');
    expect(
      renderToStaticMarkup(
        <Dashboard
          walletConfig={dashboardWalletConfig("mainnet", "ckb1short")}
          walletName="JoyID"
          openWallet={openWallet}
        />,
      ),
    ).toContain('href="https://explorer.nervos.org/address/ckb1short"');
    expect(renderToStaticMarkup(dashboard)).toContain(
      'href="https://testnet.explorer.nervos.org/address/ckt1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhxqd5v3my"',
    );
    expect(
      renderToStaticMarkup(
        <Dashboard
          walletConfig={dashboardWalletConfig("mainnet", "ckb1short")}
          walletName="JoyID"
          openWallet={openWallet}
          disabled={true}
        />,
      ),
    ).toContain('disabled=""');

    const pending = PendingDashboard({
      chain: "mainnet",
      walletName: "JoyID",
      openWallet,
    });
    elementProps<{ onClick: () => void }>(
      findElement(walletButtonOf(pending), (element) => element.type === "button"),
    ).onClick();
    expect(openWallet).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(pending)).toContain("JoyID on Mainnet");
    expect(renderToStaticMarkup(pending)).toContain("Loading address...");
  });

  it("switches disconnected network tabs", () => {
    const selectChain =
      vi.fn<Parameters<typeof DisconnectedDashboard>[0]["selectChain"]>();
    const dashboardChild = firstElement(
      childElements(DisconnectedDashboard({ chain: "mainnet", selectChain })),
    );
    const tabs = invokeElement(firstElement(childElements(dashboardChild)));
    for (const button of findElements(tabs, (element) => element.type === "button")) {
      elementProps<{ onClick: () => void }>(button).onClick();
    }
    expect(selectChain.mock.calls).toEqual([["mainnet"], ["testnet"]]);
    // The layout itself, classes and pressed state, is pinned (docs/layout.md).
    expect({
      mainnet: renderToStaticMarkup(
        <DisconnectedDashboard chain="mainnet" selectChain={selectChain} />,
      ),
      testnet: renderToStaticMarkup(
        <DisconnectedDashboard chain="testnet" selectChain={selectChain} />,
      ),
    }).toMatchSnapshot("network tabs markup");
  });

  it("renders form edits, direction changes, and balance selectors", () => {
    const setIsCkb2Udt = vi.fn<(value: boolean) => void>();
    const setText = vi.fn<(value: string) => void>();
    const draft = {
      isCkb2Udt: true,
      setIsCkb2Udt,
      text: "1.5",
      setText,
      isFrozen: false,
    };
    const balances = balanceState({
      ckbNative: 3n * CKB,
      ickbNative: 2n * CKB,
      ckbCollectable: 1n * CKB,
      ickbCollectable: 0n,
      ckbConverting: 1n * CKB,
      ickbConverting: 1n * CKB,
    });
    const element = Form({ ...draft, state: balances, chain: "testnet" });
    const input = findElement(element, (node) => node.type === "input");
    const buttons = findElements(element, (node) => node.type === "button");

    type Change = (event: {
      target: { value: string; selectionStart: number; setSelectionRange: () => void };
    }) => void;
    const typed = (value: string, selectionStart: number): Parameters<Change>[0] => ({
      target: { value, selectionStart, setSelectionRange: vi.fn<() => void>() },
    });
    elementProps<{ onChange: Change }>(input).onChange(typed(".25abc", 6));
    for (const button of buttons) {
      elementProps<{ onClick?: () => void }>(button).onClick?.();
    }

    // Only an amount's characters reach the text, by NervDAO's rule: letters, commas, later
    // dots and a 9th decimal never do, and a leading dot gains a zero. CKB Max set the SDK's
    // convertible CKB.
    const change = elementProps<{ onChange: Change }>(input).onChange;
    change(typed("1,234,5", 7));
    change(typed("1,234.5 CKB", 11));
    change(typed("007.1.23456789", 14));
    change(typed("0", 1));
    expect(setText.mock.calls).toEqual([
      ["0.25"],
      ["4"],
      ["12345"],
      ["1234.5"],
      ["7.12345678"],
      ["0"],
    ]);
    expect(setIsCkb2Udt.mock.calls).toEqual([[false]]);
    expect(
      renderToStaticMarkup(
        Form({ ...draft, text: "1234567.5", state: balances, chain: "testnet" }),
      ),
    ).toContain('value="1,234,567.5"');
    expect(renderToStaticMarkup(element)).toContain('aria-invalid="false"');
    // Neither frozen nor moving, every control stays editable.
    expect(renderToStaticMarkup(element)).not.toContain('disabled=""');
    const invalidMarkup = renderToStaticMarkup(
      <Form {...draft} text="184467440737.09551616" chain="testnet" />,
    );
    expect(invalidMarkup).toContain("Amount too large");
    expect(invalidMarkup).toContain('aria-invalid="true"');
    expect(invalidMarkup).toMatch(/aria-describedby="([^"]+)"/u);
    const describedBy = /aria-describedby="([^"]+)"/u.exec(invalidMarkup)?.[1];
    if (describedBy === undefined) {
      throw new Error("Invalid amount input is not described by its error");
    }
    expect(invalidMarkup).toContain(`id="${describedBy}"`);
    expect(invalidMarkup).toContain('role="alert"');
    expect(invalidMarkup).toContain("break-words whitespace-normal");
    expect(invalidMarkup).not.toContain("text-ellipsis whitespace-nowrap text-base");
    expect(renderToStaticMarkup(element)).toContain("CKB in wallet: 3");
    expect(renderToStaticMarkup(element)).toContain("motion-reduce:animate-none");
    // Max sits under the source alone: the SDK's convertible CKB here, none on the target.
    expect(renderToStaticMarkup(element)).toContain("Use maximum CKB: 4");
    expect(renderToStaticMarkup(element)).not.toContain("Use maximum iCKB");
    const fromIckb = Form({
      ...draft,
      isCkb2Udt: false,
      state: balances,
      chain: "testnet",
    });
    expect(renderToStaticMarkup(fromIckb)).toContain("Use maximum iCKB: 2");
    expect(
      renderToStaticMarkup(
        Form({
          ...draft,
          isCkb2Udt: false,
          state: { ...balances, ickbConvertible: 0n },
          chain: "mainnet",
        }),
      ),
    ).not.toContain("Use maximum");
    // The faucet sits under "CKB" on testnet while CKB is the target or has nothing to
    // convert, and nowhere on mainnet.
    expect(renderToStaticMarkup(element)).not.toContain("faucet.nervos.org");
    expect(renderToStaticMarkup(fromIckb)).toContain("faucet.nervos.org");
    const empty = Form({
      ...draft,
      state: { ...balances, ckbConvertible: 0n },
      chain: "testnet",
    });
    expect(renderToStaticMarkup(empty)).toContain("faucet.nervos.org");
    expect(renderToStaticMarkup(empty)).not.toContain("Use maximum");
    expect(
      renderToStaticMarkup(Form({ ...draft, state: balances, chain: "mainnet" })),
    ).not.toContain("faucet");
    elementProps<{ onClick?: () => void }>(
      findElement(
        fromIckb,
        (node) =>
          node.type === "button" &&
          elementProps<{ "aria-label"?: string }>(node)["aria-label"]?.startsWith(
            "Use maximum",
          ) === true,
      ),
    ).onClick?.();
    expect(setText.mock.lastCall).toEqual(["2"]);
    // One shannon truncates to 0.00 on screen; the accessible label keeps the exact value.
    const oneShannon = renderToStaticMarkup(
      <Form
        {...draft}
        text="1"
        chain="testnet"
        state={balanceState({
          ckbNative: 1n,
          ickbNative: 0n,
          ckbCollectable: 0n,
          ickbCollectable: 0n,
          ckbConverting: 0n,
          ickbConverting: 0n,
        })}
      />,
    );
    expect(oneShannon).toContain('aria-label="CKB in wallet: 0.00000001"');
    expect(oneShannon).toContain('aria-label="CKB converting: 0"');
    expect(oneShannon).toContain(">0.00<");
    // The unit rate beside the switch: both sides at two decimals, "..." without a quote.
    // Each figure and its unit are separate elements, so the rendered text is compared.
    expect(renderToStaticMarkup(element).replaceAll(/<[^<>]*>/gu, "")).toContain(
      "1.00 CKB⇅... iCKB",
    );
    expect(
      renderToStaticMarkup(
        <Form
          {...draft}
          text="1"
          chain="testnet"
          exchangeRatio={{ ckbScale: 1n, udtScale: 1n }}
        />,
      ),
    ).toContain("1.00 iCKB");
    expect(
      renderToStaticMarkup(
        <Form {...draft} isCkb2Udt={false} text="" chain="testnet" isFrozen={true} />,
      ),
    ).toContain('disabled=""');
    // Frozen: the amount, max and direction cannot change.
    const frozen = renderToStaticMarkup(
      <Form
        {...draft}
        isCkb2Udt={false}
        text="0"
        chain="testnet"
        state={balances}
        isFrozen={true}
      />,
    );
    expect(frozen.match(/disabled=""/gu)).toHaveLength(3);
  });

  it("lays out the form for each balance and draft state", () => {
    const draft = {
      isCkb2Udt: true,
      setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
      text: "1",
      setText: vi.fn<(value: string) => void>(),
      isFrozen: false,
    };
    const balances = {
      ckbNative: 3n * CKB,
      ickbNative: 2n * CKB,
      ckbCollectable: 1n * CKB,
      ickbCollectable: 0n,
      ckbConverting: 1n * CKB,
      ickbConverting: 0n,
    };
    const render = (props: Partial<Parameters<typeof Form>[0]>): string =>
      renderToStaticMarkup(
        <Form {...draft} chain="testnet" state={balanceState(balances)} {...props} />,
      );

    // The layout itself, classes and placeholders, is pinned (docs/layout.md).
    expect({
      // An empty draft at a known rate: two placeholders, CKB converting, iCKB settled.
      placeholder: render({
        text: "",
        chain: "mainnet",
        exchangeRatio: { ckbScale: 1n, udtScale: 1n },
      }),
      // iCKB to convert with none available: its Max, no faucet under it.
      ickbSourceEmpty: render({
        isCkb2Udt: false,
        state: { ...balanceState(balances), ickbConvertible: 0n },
      }),
      // CKB as the target on mainnet: no faucet.
      mainnetCkbTarget: render({ isCkb2Udt: false, chain: "mainnet" }),
      // Everything beyond the native CKB returns with the next transaction: no pulse.
      collectable: render({
        state: balanceState({ ...balances, ckbCollectable: 2n * CKB, ckbConverting: 0n }),
      }),
    }).toMatchSnapshot("form markup by state");
  });

  it("puts the caret back after the characters it followed once the box regroups", async () => {
    // Typing "9" after the "1,2" of "1,234": the box regroups to "12,934".
    const target = {
      value: "1,2934",
      selectionStart: 4,
      setSelectionRange: vi.fn<(start: number, end: number) => void>(),
    };
    const element = Form({
      isCkb2Udt: true,
      setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
      text: "1234",
      setText: (raw: string) => {
        target.value = groupDigits(raw);
      },
      isFrozen: false,
      chain: "mainnet",
    });
    const input = findElement(element, (node) => node.type === "input");

    elementProps<{ onChange: (event: { target: typeof target }) => void }>(
      input,
    ).onChange({
      target,
    });
    await Promise.resolve();

    expect(target.setSelectionRange).toHaveBeenCalledWith(4, 4);

    // A letter typed after the "1,2" of "1,234" is dropped: the caret stays after the "2".
    target.value = "1,2a34";
    target.selectionStart = 4;
    elementProps<{ onChange: (event: { target: typeof target }) => void }>(
      input,
    ).onChange({
      target,
    });
    await Promise.resolve();

    expect(target.value).toBe("1,234");
    expect(target.setSelectionRange).toHaveBeenLastCalledWith(3, 3);
  });

  it("renders the wallet page and the quote page around the caller's slots", () => {
    const draft = {
      isCkb2Udt: true,
      setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
      text: "1",
      setText: vi.fn<(value: string) => void>(),
    };
    // The header goes to the title block's mount, found by its id.
    vi.stubGlobal("document", {
      getElementById: (id: string) => (id === "wallet-header" ? {} : null),
    });

    const page = <WalletPage header="Header" form="Form" action="Act" chart="Chart" />;
    expect(renderToStaticMarkup(page)).toContain("Header");
    expect(renderToStaticMarkup(page)).toContain("Form");
    // Without the header mount the page renders its sections alone.
    vi.stubGlobal("document", { getElementById: () => null });
    expect(renderToStaticMarkup(page)).not.toContain("Header");
    expect(renderToStaticMarkup(page)).toContain("Chart");
    vi.stubGlobal("document", { getElementById: () => ({}) });
    const quote = renderToStaticMarkup(
      <QuotePage {...draft} chain="testnet" header="Pending header" action="Connect" />,
    );
    expect(quote).toContain("Pending header");
    expect(quote).toContain("Connect");
    expect(quote).toContain('value="1"');
    // Before the wallet's data is read the draft stays editable.
    expect(quote).not.toContain('disabled=""');
  });

  it("keeps an invalid quote amount out of chart calculations", () => {
    vi.stubGlobal("document", { getElementById: () => ({}) });
    const quote = QuotePage({
      isCkb2Udt: false,
      setIsCkb2Udt: vi.fn<(value: boolean) => void>(),
      text: "184467440737.09551616",
      setText: vi.fn<(value: string) => void>(),
      chain: "mainnet",
      header: undefined,
      action: undefined,
    });
    const chart = findElement(quote, (element) => element.type === RateChart);
    expect(elementProps<Parameters<typeof RateChart>[0]>(chart)).toMatchObject({
      amount: 0n,
      isCkb2Udt: false,
    });
  });

  it("renders wallet gate support actions", () => {
    const open = vi.fn<() => void>();
    elementProps<{ onClick: () => void }>(
      findElement(SwitchingWalletNetwork({ open }), (node) => node.type === "button"),
    ).onClick();

    expect(open).toHaveBeenCalledTimes(1);
  });
});

/** Renders the dashboard's wallet button, found by the callback only it receives. */
function walletButtonOf(dashboard: ReactElement): ReactElement {
  return invokeElement(
    findElement(dashboard, (element) => "openWallet" in elementProps<object>(element)),
  );
}

function dashboardWalletConfig(
  chain: Parameters<typeof Dashboard>[0]["walletConfig"]["chain"],
  address: string,
): Parameters<typeof Dashboard>[0]["walletConfig"] {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- Dashboard only reads chain and address from the wallet config.
  return { chain, address } as Parameters<typeof Dashboard>[0]["walletConfig"];
}
