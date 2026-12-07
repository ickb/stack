import { ickb } from "@ickb/sdk";
import { queryOptions } from "@tanstack/react-query";
import { buildTransactionPreview } from "../action/transaction.ts";
import type { RootConfig, TxInfo, WalletConfig } from "../shared/utils.ts";

/** The SDK's state with what this app derives from it. */
export interface L1StateType extends ickb.State {
  stateId: string;
  txBuilder: (isCkb2Udt: boolean, amount: bigint) => Promise<TxInfo>;
  /**
   * A withdrawal or order stays after the next collection: the intent line says so. Either
   * holds CKB, so the CKB still converting tells.
   */
  hasConverting: boolean;
}

export interface QuoteState {
  exchangeRatio: ickb.ExchangeRatio;
  tipTimestamp: bigint;
}

/** Builds the L1 account query options for one wallet config. */
export function l1StateOptions(
  walletConfig: WalletConfig,
  isFrozen: boolean,
): {
  enabled: boolean;
  retry: number;
  refetchInterval: number;
  queryKey: readonly [WalletConfig["chain"], string, number, "l1State"];
  queryFn: () => Promise<L1StateType>;
} {
  return {
    enabled: !isFrozen,
    retry: 2,
    refetchInterval: 60_000,
    queryKey: l1StateQueryKey(walletConfig),
    queryFn: async () => getL1State(walletConfig),
  };
}

/**
 * The quote: the exchange ratio at the tip, read before a wallet connects.
 *
 * @remarks Keyed by the client's object identity, so each client reads its own tip.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- queryOptions types the key with its data, which a written type would only restate.
export function quoteStateOptions(rootConfig: RootConfig) {
  return queryOptions({
    retry: 2,
    refetchInterval: 60_000,
    queryKey: [
      rootConfig.chain,
      objectIdentityKey(rootConfig.cccClient),
      // Any name apart from the other queries' keys works.
      // Stryker disable next-line StringLiteral: see above.
      "quoteState",
    ],
    queryFn: async (): Promise<QuoteState> => {
      const tipHeader = await rootConfig.cccClient.getTipHeader();
      return {
        exchangeRatio: ickb.exchangeRatioAt(tipHeader),
        tipTimestamp: tipHeader.timestamp,
      };
    },
  });
}

/**
 * Loads L1 account state and prepares the transaction-preview context for the current wallet.
 *
 * @remarks The stateId is the identity of this fetch's sampled state, so every fetch
 * gets a new preview. The builder closes over the current
 * wallet config, client, and signer supplied by the UI.
 */
export async function getL1State(walletConfig: WalletConfig): Promise<L1StateType> {
  const state = await ickb.readState(walletConfig.signer);

  return {
    ...state,
    stateId: String(objectIdentityKey(state)),
    txBuilder: async (isCkb2Udt, amount) =>
      buildTransactionPreview(state, isCkb2Udt, amount, walletConfig),
    hasConverting: state.ckbConverting > 0n,
  };
}

let nextObjectKey = 1;
const objectKeys = new WeakMap<object, number>();

/**
 * Assigns a stable process-local cache key to one object instance.
 *
 * @remarks Keys are identity-based and WeakMap-backed; structurally equal objects never share a key unless they are the same object.
 */
export function objectIdentityKey(value: object): number {
  const existing = objectKeys.get(value);
  if (existing !== undefined) {
    return existing;
  }

  const key = nextObjectKey;
  nextObjectKey += 1;
  objectKeys.set(value, key);
  return key;
}

/**
 * Builds the L1 account query key for one wallet config object.
 *
 * @remarks The wallet config is rebuilt whenever its signer, locks, or client change, so its
 * object identity is the cache boundary; a refetched config starts a cold L1 query.
 */
export function l1StateQueryKey(
  walletConfig: Pick<WalletConfig, "chain" | "address"> & object,
): readonly [WalletConfig["chain"], string, number, "l1State"] {
  return [
    walletConfig.chain,
    walletConfig.address,
    objectIdentityKey(walletConfig),
    "l1State",
  ] as const;
}
