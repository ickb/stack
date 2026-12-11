import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import { committedTransactionResponse, script, StubClient } from "@ickb/testkit";
import { describe, expect, it } from "vitest";
import { headersByNumber } from "../../src/utils/utils.ts";
import { verifiedClient } from "../../src/utils/verified_client.ts";
import { TESTNET_HEADERS } from "./fixtures/testnet_headers.ts";

const [GENESIS_RAW, BLOCK_RAW] = TESTNET_HEADERS;
const GENESIS = cccA.JsonRpcTransformers.blockHeaderTo(GENESIS_RAW);
const BLOCK = cccA.JsonRpcTransformers.blockHeaderTo(BLOCK_RAW);

/** A client answering `header` from every header read. */
function answering(header: ccc.ClientBlockHeader | undefined): ccc.Client {
  const cell = ccc.Cell.from({
    outPoint: { txHash: `0x${"11".repeat(32)}`, index: 0n },
    cellOutput: { capacity: 0n, lock: script("22") },
    outputData: "0x",
  });
  const answer = async (): Promise<ccc.ClientBlockHeader | undefined> => {
    await Promise.resolve();
    return header;
  };
  return verifiedClient(
    new StubClient({
      getTipHeader: async (): Promise<ccc.ClientBlockHeader> =>
        (await answer()) ?? GENESIS,
      getHeaderByNumber: answer,
      getCellWithHeader: async (): ReturnType<ccc.Client["getCellWithHeader"]> => {
        const answered = await answer();
        return answered === undefined ? undefined : { cell, header: answered };
      },
    }),
  );
}

describe("verifiedClient", () => {
  it("hands out real testnet headers, genesis and a mined block, as the node answered them", async () => {
    for (const header of [GENESIS, BLOCK]) {
      const client = answering(header);
      await expect(client.getTipHeader()).resolves.toBe(header);
      await expect(client.getHeaderByNumber(header.number)).resolves.toBe(header);
      await expect(
        client.getCellWithHeader({ txHash: header.hash, index: 0n }),
      ).resolves.toMatchObject({ header });
    }
  });

  it("refuses a real header of another block than the one asked for", async () => {
    const client = answering(BLOCK);
    await expect(client.getHeaderByNumber(GENESIS.number)).rejects.toThrow(
      `Header ${BLOCK.hash} answers for block 0`,
    );
  });

  it("passes an absent header through", async () => {
    const client = answering(undefined);
    await expect(client.getHeaderByNumber(1n)).resolves.toBeUndefined();
    await expect(
      client.getCellWithHeader({ txHash: GENESIS.hash, index: 0n }),
    ).resolves.toBeUndefined();
  });

  it("keeps a missing header absent, which headersByNumber refuses", async () => {
    const client = answering(undefined);

    await expect(client.getHeaderByNumber(7n)).resolves.toBeUndefined();
    await expect(headersByNumber(client, [7n, 7n])).rejects.toThrow(
      "Header not found for block number 7",
    );
  });

  it("serves a cell from its verified creating transaction, cache first", async () => {
    const created = ccc.Transaction.from({
      outputs: [{ capacity: 7n, lock: script("22") }],
      outputsData: ["0xab"],
    });
    const forged = ccc.Transaction.from({
      outputs: [{ capacity: 1n, lock: script("22") }],
      outputsData: ["0x"],
    });
    const txHash = created.hash();
    const reads: ccc.Hex[] = [];
    const inner = new StubClient({
      getTransaction: async (asked): Promise<ccc.ClientTransactionResponse> => {
        await Promise.resolve();
        reads.push(ccc.hexFrom(asked));
        // An honest answer for the created transaction, a forged body for any other.
        return committedTransactionResponse(
          ccc.hexFrom(asked) === txHash ? created : forged,
        );
      },
    });
    const client = verifiedClient(inner);

    const cell = await client.getCell({ txHash, index: 0n });
    expect(cell?.cellOutput).toEqual(created.getOutput(0)?.cellOutput);
    expect(cell?.outputData).toBe("0xab");
    await expect(client.getCell({ txHash, index: 1n })).resolves.toBeUndefined();
    await expect(
      client.getCell({ txHash: `0x${"55".repeat(32)}`, index: 0n }),
    ).rejects.toThrow("was answered with a body of another hash");

    reads.length = 0;
    await client.cache.recordTransactionResponses(committedTransactionResponse(created));
    expect((await client.getCell({ txHash, index: 0n }))?.outputData).toBe("0xab");
    expect(reads).toEqual([]);
  });
});
