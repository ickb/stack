import type * as ConnectorModule from "@ckb-ccc/connector-react";
import { ickb } from "@ickb/sdk";
import { StubClient } from "@ickb/testkit";
import { environmentManager, notifyManager } from "@tanstack/react-query";
import { afterEach, beforeEach, vi } from "vitest";
import type { transact as transactType } from "../../../src/action/actionTransaction.ts";

interface ConnectorMock {
  ccc: {
    client: unknown;
    close: ReturnType<typeof vi.fn>;
    open: ReturnType<typeof vi.fn>;
    setClient: ReturnType<typeof vi.fn>;
    wallet?: { name?: string };
    signerInfo?: { name?: string };
  };
  signer: unknown;
}

const mocks = vi.hoisted(
  (): {
    connectorMock: ConnectorMock;
    transactMock: {
      transact: ReturnType<typeof vi.fn<typeof transactType>>;
    };
  } => ({
    connectorMock: {
      ccc: {
        client: undefined,
        close: vi.fn<() => void>(),
        open: vi.fn<() => void>(),
        setClient: vi.fn<(client: unknown) => void>(),
        wallet: undefined,
        signerInfo: undefined,
      },
      signer: undefined,
    },
    transactMock: {
      transact: vi.fn(async (params) => {
        params.setPhase("preparing");
        await params.refreshState();
      }),
    },
  }),
);

export const connectorMock = mocks.connectorMock;
export const transactMock = mocks.transactMock;

vi.mock(import("@ckb-ccc/connector-react"), async () => {
  const React = await import("react");
  const Provider: typeof ConnectorModule.Provider = ({ children }) =>
    React.createElement(React.Fragment, undefined, children);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- Connector hook mock returns the fixture subset read by production through the connector hook type.
  const useCcc = (() => connectorMock.ccc) as unknown as typeof ConnectorModule.useCcc;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, @typescript-eslint/promise-function-async, no-restricted-syntax -- Signer hook mock returns fixture state through the connector hook type.
  const useSigner = (() =>
    connectorMock.signer) as unknown as typeof ConnectorModule.useSigner;
  return { Provider, useCcc, useSigner };
});

vi.mock(import("../../../src/action/actionTransaction.ts"), () => transactMock);

// The SDK's read and build are its own tests'; each test here scripts what they return.
vi.mock(import("@ickb/sdk"), async (importActual) => {
  const { ickb: actual } = await importActual();
  return {
    ickb: { ...actual, readState: vi.fn(), buildConversionTransaction: vi.fn() },
  };
});

// Without a window TanStack Query takes Node for a server and schedules no polling.
environmentManager.setIsServer(() => false);
// TanStack Query batches its notifications in a setTimeout(0), which fake timers set during a
// tick move a millisecond on, out of a zero advance's reach; a microtask lands them in act.
notifyManager.setScheduler((callback) => {
  queueMicrotask(callback);
});

beforeEach(() => {
  connectorMock.ccc.client = new StubClient({ addressPrefix: "ckb" });
  connectorMock.ccc.close.mockClear();
  connectorMock.ccc.open.mockClear();
  connectorMock.ccc.setClient.mockClear();
  connectorMock.ccc.wallet = undefined;
  connectorMock.ccc.signerInfo = undefined;
  connectorMock.signer = undefined;
  transactMock.transact.mockClear();
  vi.mocked(ickb.readState).mockReset();
  // By default every preview has nothing to sign, as for an account with nothing to collect.
  vi.mocked(ickb.buildConversionTransaction)
    .mockReset()
    .mockResolvedValue({ ok: false, reason: "nothing-to-collect" });
  vi.stubGlobal("localStorage", storage());
});

afterEach(async () => {
  // The app's one query client outlives a test; each starts on an empty cache.
  const { queryClient } = await import("../../../src/app/interfaceConfig.ts");
  queryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function storage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
}
