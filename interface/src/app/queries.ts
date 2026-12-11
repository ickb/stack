import { ickb } from "@ickb/sdk";
import { queryOptions } from "@tanstack/react-query";
import type { RootConfig, WalletConfig } from "../shared/utils.ts";

export interface QuoteState {
  exchangeRatio: ickb.ExchangeRatio;
  tipTimestamp: bigint;
}

/** The signer's account state, the SDK's read as it is, polled while no attempt holds it. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- queryOptions types the key with its data, which a written type would only restate.
export function l1StateOptions(walletConfig: WalletConfig, isFrozen: boolean) {
  return queryOptions({
    enabled: !isFrozen,
    retry: 2,
    refetchInterval: 60_000,
    queryKey: l1StateQueryKey(walletConfig),
    queryFn: async () => ickb.readState(walletConfig.signer),
  });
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
  // Stryker disable next-line AssignmentOperator: a decreasing counter gives every object a distinct key too.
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
