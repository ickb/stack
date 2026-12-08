import { ccc } from "@ckb-ccc/core";
import type { cccA } from "@ckb-ccc/core/advanced";
import { committedTransactionResponse, script, type StubCell } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { DAO, OWNED_OWNER } from "../../src/constants.ts";
import { WALLET_LOCK_UP } from "../../src/dao.ts";
import { internalsOf } from "../../src/internal.ts";
import { OwnerDataCodec } from "../../src/owned_owner.ts";
import { readState } from "../../src/state.ts";
import { hash, headerLike } from "../transaction/base/support/sdk_core_support.ts";
import { anchoredAt, FeeRateStubClient } from "./l1_account/support/sdk_l1_support.ts";

/** A signer whose addresses the test sets, over the client it is given. */
class AddressStubSigner extends ccc.SignerCkbPrivateKey {
  public addresses: ccc.Address[];
  private readonly recommended: ccc.Address;

  constructor(client: ccc.Client, recommended: ccc.Script, others: ccc.Script[]) {
    super(client, `0x${"11".repeat(32)}`);
    this.recommended = new ccc.Address(recommended, "ckt");
    this.addresses = others.map((lock) => new ccc.Address(lock, "ckt"));
  }

  public override async getRecommendedAddressObj(): Promise<ccc.Address> {
    await Promise.resolve();
    return this.recommended;
  }

  public override async getAddressObjs(): Promise<ccc.Address[]> {
    await Promise.resolve();
    return this.addresses;
  }
}

describe("readState", () => {
  it("scans every lock of the signer's addresses, asked again on each read", async () => {
    const recommended = script("11");
    const second = script("22");
    const added = script("33");
    const cells = new Map(
      [recommended, second, added].map((lock, index) => [
        lock.hash(),
        ccc.Cell.from({
          outPoint: { txHash: hash(String(81 + index)), index: 0n },
          cellOutput: { capacity: ccc.fixedPointFrom(100), lock },
          outputData: "0x",
        }),
      ]),
    );
    const client = new FeeRateStubClient({
      ...anchoredAt(headerLike(1n, { timestamp: BigInt(Date.now()) })),
      cells: ({ script: key }: cccA.JsonRpcIndexerSearchKey): readonly StubCell[] => {
        const found = cells.get(
          ccc.Script.from({
            codeHash: key.code_hash,
            hashType: key.hash_type,
            args: key.args,
          }).hash(),
        );
        return found === undefined ? [] : [found];
      },
    });
    const signer = new AddressStubSigner(client, recommended, [second]);

    const state = await readState(signer);
    const internals = internalsOf(state);

    expect(internals.cells.map(({ cellOutput }) => cellOutput.lock)).toEqual([
      recommended,
      second,
    ]);
    // Every output a conversion creates goes to the recommended lock, under wallet timing.
    expect(internals.changeLock).toEqual(recommended);
    expect(internals.lockUp).toBe(WALLET_LOCK_UP);
    expect(state.ckbNative).toBe(ccc.fixedPointFrom(200));

    signer.addresses.push(new ccc.Address(added, "ckt"));
    const next = internalsOf(await readState(signer));

    expect(next.cells.map(({ cellOutput }) => cellOutput.lock)).toEqual([
      recommended,
      second,
      added,
    ]);
  });
});

describe("readState, a withdrawal request held", () => {
  it("reads the request's deposit header once, for the account and its position", async () => {
    const lock = script("11");
    // The request, from a deposit in block 3, and its owner marker, outputs of one body.
    const marker = { capacity: ccc.fixedPointFrom(61), lock, type: OWNED_OWNER };
    const markerData = OwnerDataCodec.encode({ ownedDistance: -1n });
    const tx = ccc.Transaction.from({
      outputs: [
        { capacity: ccc.fixedPointFrom(100082), lock: OWNED_OWNER, type: DAO },
        marker,
      ],
      outputsData: [ccc.mol.Uint64LE.encode(3n), markerData],
    });
    const owner = ccc.Cell.from({
      outPoint: { txHash: tx.hash(), index: 1n },
      cellOutput: marker,
      outputData: markerData,
    });
    const reads: bigint[] = [];
    const anchored = anchoredAt(
      headerLike(10n, { timestamp: BigInt(Date.now()) }),
      new Map([3n, 4n].map((number) => [number, headerLike(number)])),
    );
    const client = new FeeRateStubClient({
      ...anchored,
      getHeaderByNumber: async (number): ReturnType<ccc.Client["getHeaderByNumber"]> => {
        reads.push(ccc.numFrom(number));
        return anchored.getHeaderByNumber?.(number);
      },
      cells: ({ script: key }: cccA.JsonRpcIndexerSearchKey): readonly StubCell[] =>
        ccc.Script.from({
          codeHash: key.code_hash,
          hashType: key.hash_type,
          args: key.args,
        }).eq(lock)
          ? [{ cell: owner, blockNumber: 4n }]
          : [],
      getTransaction: async (txHash): ReturnType<ccc.Client["getTransaction"]> => {
        await Promise.resolve();
        return ccc.hexFrom(txHash) === tx.hash()
          ? committedTransactionResponse(tx)
          : undefined;
      },
    });

    const state = await readState(new AddressStubSigner(client, lock, []));

    expect(state.positions).toHaveLength(1);
    expect(reads.filter((number) => number === 3n)).toHaveLength(1);
  });

  it("stops the CKB Max of a wallet holding more at 10M CKB, the wallet's buy limit", async () => {
    const lock = script("11");
    const cell = ccc.Cell.from({
      outPoint: { txHash: hash("81"), index: 0n },
      cellOutput: { capacity: ccc.fixedPointFrom(20_000_000), lock },
      outputData: "0x",
    });
    const client = new FeeRateStubClient({
      ...anchoredAt(headerLike(1n, { timestamp: BigInt(Date.now()) })),
      cells: ({ script: key }: cccA.JsonRpcIndexerSearchKey): readonly StubCell[] =>
        ccc.Script.from({
          codeHash: key.code_hash,
          hashType: key.hash_type,
          args: key.args,
        }).eq(lock)
          ? [cell]
          : [],
    });

    const state = await readState(new AddressStubSigner(client, lock, []));

    expect(state.ckbConvertible).toBe(ccc.fixedPointFrom(10_000_000));
  });
});
