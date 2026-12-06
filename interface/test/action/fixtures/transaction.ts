import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";

import { byte32FromByte, offlineTestnetClient } from "@ickb/testkit";
import { QueryClient } from "@tanstack/react-query";
import { vi } from "vitest";
import type { buildTransactionPreview } from "../../../src/action/transaction.ts";
import type { SendableTx } from "../../../src/shared/utils.ts";
import { testSigner } from "../../app/fixtures/query.ts";

type BuildConversionTransactionMock = ReturnType<
  typeof vi.fn<typeof ickb.buildConversionTransaction>
>;
/** A built conversion: these fixtures build no collection. */
type SuccessfulPlan = Extract<
  ickb.ConversionTransactionResult,
  { ok: true; conversionKind: "order" | "direct-plus-order" }
>;
type FailedPlan = Extract<ickb.ConversionTransactionResult, { ok: false }>;

/**
 * A wallet config, with the SDK's build scripted as `ickb.buildConversionTransaction` (by
 * default a success): the calling test file mocks it in `@ickb/sdk`.
 */
export function walletConfigWith(
  overrides: { buildConversionTransaction?: typeof ickb.buildConversionTransaction } = {},
): Parameters<typeof buildTransactionPreview>[3] {
  vi.mocked(ickb.buildConversionTransaction).mockImplementation(
    overrides.buildConversionTransaction ??
      (async (): Promise<ickb.ConversionTransactionResult> => {
        await Promise.resolve();
        return successfulPlan({ tx: ccc.Transaction.default() });
      }),
  );
  const cccClient = offlineTestnetClient();
  return {
    chain: "testnet",
    cccClient,
    queryClient: new QueryClient(),
    signer: testSigner(cccClient),
    address: "ckt1test",
  };
}

export function buildConversionTransactionMock(
  result?: ickb.ConversionTransactionResult,
): BuildConversionTransactionMock {
  return vi
    .fn<typeof ickb.buildConversionTransaction>()
    .mockResolvedValue(result ?? successfulPlan());
}

/** What an order's cells and its master take, as a 2,000 CKB order showed. */
export const ORDER_CELLS = ccc.fixedPointFrom(295);

export function successfulPlan(overrides: Partial<SuccessfulPlan> = {}): SuccessfulPlan {
  return {
    ok: true,
    tx: txWithInput("aa"),
    networkFee: 1n,
    readyAt: new Date(0),
    conversionKind: "order",
    cellSpace: ORDER_CELLS,
    conversionFee: 0n,
    ...overrides,
  };
}

export function collectionPlan(): ickb.ConversionTransactionResult {
  return {
    ok: true,
    tx: txWithInput("aa"),
    networkFee: 1n,
    conversionKind: "collect-only",
  };
}

export function failedPlan(
  reason:
    | "insufficient-ckb"
    | "insufficient-ickb"
    | "exceeds-one-transaction"
    | "nothing-to-collect"
    | "inputs-pending",
): FailedPlan {
  return { ok: false, reason };
}

/** A completed conversion ready to sign, spending one input from `txHashByte`. */
export function activeTxInfo(
  txHashByte = "11",
  overrides: Partial<SuccessfulPlan> = {},
): SuccessfulPlan & SendableTx {
  return {
    ok: true,
    tx: txWithInput(txHashByte),
    networkFee: 1n,
    readyAt: new Date(0),
    conversionKind: "direct-plus-order",
    cellSpace: ORDER_CELLS,
    conversionFee: 0n,
    ...overrides,
  };
}

export function txWithInput(txHashByte: string): ccc.Transaction {
  const tx = ccc.Transaction.default();
  tx.inputs.push(
    ccc.CellInput.from({
      previousOutput: {
        txHash: byte32FromByte(txHashByte),
        index: 0n,
      },
    }),
  );
  return tx;
}

export function state(overrides: Partial<ickb.State> = {}): ickb.State {
  return {
    exchangeRatio: { ckbScale: 1n, udtScale: 1n },
    ckbNative: 0n,
    ickbNative: 0n,
    ckbCollectable: 0n,
    ickbCollectable: 0n,
    cellSpaceCollectable: 0n,
    ckbConverting: 0n,
    ickbConverting: 0n,
    ckbConvertible: 0n,
    ickbConvertible: 0n,
    hasCollectable: false,
    positions: [],
    poolCkb: 0n,
    apyPercent: 0,
    ...overrides,
  };
}
