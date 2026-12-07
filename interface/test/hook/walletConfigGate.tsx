import { focusManager, onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { elementProps } from "../support/react.ts";
import { inAct, renderHook, settle } from "../support/renderHook.ts";
import { walletConfigGateProps, walletSigner } from "./fixtures/data.ts";
import {
  App,
  queryClient,
  QuotePage,
  WalletConfigGate,
  type ActionLayout,
} from "./fixtures/modules.ts";

type GateProps = Parameters<typeof WalletConfigGate>[0];
type GateElement = ReturnType<typeof WalletConfigGate>;

afterEach(() => {
  // eslint-disable-next-line sonarjs/no-undefined-argument -- Undefined returns focus to the browser's own signal.
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

describe("hook-based wallet config gate", () => {
  it("shows the connect step until the read lands, then renders the app once", async () => {
    const signer = walletSigner(false);
    const connected = Promise.withResolvers<undefined>();
    signer.connect.mockReturnValueOnce(connected.promise);
    const props = walletConfigGateProps(signer);
    const { result, rerender, unmount } = await renderGate(props);

    const connecting = pendingAction(result.current);
    expect(connecting).toMatchObject({
      action: "Connect wallet",
      disabled: true,
      isDone: false,
      message: "JoyID may ask you to authorize this connection.",
    });
    expect(connecting.onAction).toBeUndefined();
    // The draft and the wallet button stay live while the wallet is read.
    expect(elementProps<object>(result.current)).toMatchObject({
      isCkb2Udt: true,
      text: "1",
    });
    expect(
      elementProps<object>(elementProps<{ header: GateElement }>(result.current).header),
    ).toMatchObject({ walletName: "JoyID", openWallet: props.openWallet });

    connected.resolve(undefined);
    await settle();
    expect(result.current.type).toBe(App);
    expect(elementProps<object>(result.current)).toMatchObject({
      walletName: "JoyID",
      openWallet: props.openWallet,
      isCkb2Udt: true,
      text: "1",
    });
    const { walletConfig } = elementProps<Parameters<typeof App>[0]>(result.current);
    expect(walletConfig.address).toBe("ckt1recommended");

    // The same signer and config read nothing again, however often the gate renders.
    await rerender({ ...props, text: "2" });
    await settle();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- vi.fn() spy typed through ccc.Signer; the reference captures no `this`.
    expect(signer.connect).toHaveBeenCalledTimes(1);
    // One read asks once, for the wallet's address: the state read asks for the locks.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- vi.fn() spy typed through ccc.Signer; the reference captures no `this`.
    expect(signer.getRecommendedAddressObj).toHaveBeenCalledTimes(1);
    expect(elementProps<Parameters<typeof App>[0]>(result.current).walletConfig).toBe(
      walletConfig,
    );
    // Nor does the window regaining focus or the network coming back.
    await inAct(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await settle();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- vi.fn() spy typed through ccc.Signer; the reference captures no `this`.
    expect(signer.getRecommendedAddressObj).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("shows the read's error with a retry that reads again, and skips connect when connected", async () => {
    // The query cache logs each failed read.
    const log = vi.spyOn(console, "error").mockReturnValue();
    const signer = walletSigner(true);
    signer.getRecommendedAddressObj.mockRejectedValueOnce(new Error("denied"));
    const { result, unmount } = await renderGate(walletConfigGateProps(signer));
    await settle();

    const failed = pendingAction(result.current);
    expect(failed).toMatchObject({
      action: "Retry wallet data",
      disabled: false,
      isDone: true,
      message: "⚠\u{FE0E} Unable to connect to JoyID: denied",
    });

    // The retry's read is pending: the gate shows the connect step, not the old error.
    const retried = Promise.withResolvers<unknown>();
    signer.getRecommendedAddressObj.mockReturnValueOnce(retried.promise);
    await inAct(() => {
      failed.onAction?.();
    });
    expect(pendingAction(result.current).action).toBe("Connect wallet");
    retried.reject(new Error("denied again"));
    await settle();

    // A second retry reads again too.
    await inAct(() => {
      pendingAction(result.current).onAction?.();
    });
    await settle();
    expect(result.current.type).toBe(App);
    // One ask per read: the failed one, the pending retry and the last retry.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- vi.fn() spy typed through ccc.Signer; the reference captures no `this`.
    expect(signer.getRecommendedAddressObj).toHaveBeenCalledTimes(3);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- vi.fn() spy typed through ccc.Signer; the reference captures no `this`.
    expect(signer.connect).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
    await unmount();
  });

  it("shows a new signer's account, never the old one, even when the old read lands last", async () => {
    const first = walletSigner(true);
    const second = walletSigner(true);
    const firstAddress = Promise.withResolvers<unknown>();
    first.getRecommendedAddressObj.mockReturnValueOnce(firstAddress.promise);
    second.getRecommendedAddressObj.mockResolvedValueOnce({
      toString: (): string => "ckt1second",
    });
    const props = walletConfigGateProps(first);
    const { result, rerender, unmount } = await renderGate(props);

    await rerender({ ...props, signer: second });
    await settle();
    const shown = (): Parameters<typeof App>[0]["walletConfig"] =>
      elementProps<Parameters<typeof App>[0]>(result.current).walletConfig;
    expect(shown()).toMatchObject({ signer: second, address: "ckt1second" });

    // The first signer's read lands last; taking it would show the wrong account.
    firstAddress.resolve({ toString: (): string => "ckt1first" });
    await settle();
    expect(shown()).toMatchObject({ signer: second, address: "ckt1second" });
    // The landed read, shown nowhere, leaves the cache in a timer of its own.
    await settle();

    // Back on the first signer, its read is not the one that landed unseen: it reads again,
    // showing the connect step meanwhile.
    const again = Promise.withResolvers<unknown>();
    first.getRecommendedAddressObj.mockReturnValueOnce(again.promise);
    await rerender(props);
    expect(pendingAction(result.current).action).toBe("Connect wallet");
    again.resolve({ toString: (): string => "ckt1first" });
    await settle();
    expect(shown()).toMatchObject({ signer: first, address: "ckt1first" });
    await unmount();
  });
});

/** The props of the action the quote page shows while the read is pending or failed. */
function pendingAction(element: GateElement): Parameters<typeof ActionLayout>[0] {
  expect(element.type).toBe(QuotePage);
  const { action } = elementProps<{ action: GateElement }>(element);
  return elementProps<Parameters<typeof ActionLayout>[0]>(action);
}

async function renderGate(
  props: GateProps,
): ReturnType<typeof renderHook<GateProps, GateElement>> {
  return renderHook((current: GateProps) => WalletConfigGate(current), props, {
    queryClient,
  });
}
