import { ccc } from "@ckb-ccc/core";

/**
 * Wraps `inner` into a client that checks the reads the SDK makes: every header it hands
 * out against the header's own hash, a header read by number against the number asked
 * for, a transaction read by hash against the hash of its body, and a cell against the
 * body of its creating transaction. Other reads pass through unchecked; the cell
 * beside `getCellWithHeader`'s header is one, since the SDK reads only its header.
 *
 * @remarks It wraps the client, not the SDK's readers, because CCC's own DAO valuation
 * (`Cell.getNervosDaoInfo`, in the send) reads headers through the client it is given.
 * One wrapper lives for one state read or one send, so its shared reads (a block's header,
 * a creating transaction) never outlive what a reorg could change, and a failed one fails
 * that read as a whole rather than being retried. Completion, signing and the status reads
 * use the signer's client unwrapped on purpose: the send checks every cell completion
 * valued, witnesses and cell deps belong to the signer, and a status has nothing to check
 * against. Why each check exists: sdk/docs/node_trust.md.
 */
export function verifiedClient(inner: ccc.Client): ccc.Client {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- a ccc.Proxy.Base subclass has Client.prototype in its runtime chain, but the rule cannot see through the mixin's intersection-typed base.
  return new VerifiedClient(inner);
}

// @ts-expect-error TS2655: the abstract members are forwarded by the proxy at runtime, as in CCC's own connector.
class VerifiedClient extends ccc.Proxy.Base(ccc.Client) {
  // No `ccc.Proxy.localKeys` list: the fields below are own properties of the proxy's
  // target, which CCC's proxy already keeps local rather than forwarding to `inner`.

  /** Creating transactions `getCell` read, so concurrent reads of one share a request. */
  private readonly bodies = new Map<
    ccc.Hex,
    Promise<ccc.ClientTransactionResponse | undefined>
  >();

  /** Headers read by number, so concurrent reads of one block share a request. */
  private readonly headers = new Map<
    ccc.Num,
    Promise<ccc.ClientBlockHeader | undefined>
  >();

  // `getHeaderByHash` is deliberately not overridden, since nothing calls it (d556e664):
  // it passes through, so a caller would get an unchecked header and must add the check
  // here first.
  public override async getTipHeader(): Promise<ccc.ClientBlockHeader> {
    return verified(await this[ccc.Proxy.inner].getTipHeader());
  }

  public override async getHeaderByNumber(
    ...args: Parameters<ccc.Client["getHeaderByNumber"]>
  ): Promise<ccc.ClientBlockHeader | undefined> {
    const number = ccc.numFrom(args[0]);
    let header = this.headers.get(number);
    if (header === undefined) {
      header = this.readHeader(number, args);
      this.headers.set(number, header);
    }
    return header;
  }

  private async readHeader(
    number: ccc.Num,
    args: Parameters<ccc.Client["getHeaderByNumber"]>,
  ): Promise<ccc.ClientBlockHeader | undefined> {
    const header = ccc.apply(
      verified,
      await this[ccc.Proxy.inner].getHeaderByNumber(...args),
    );
    if (header !== undefined && header.number !== number) {
      throw new Error(`Header ${header.hash} answers for block ${number.toString()}`);
    }
    return header;
  }

  public override async getTransaction(
    ...args: Parameters<ccc.Client["getTransaction"]>
  ): ReturnType<ccc.Client["getTransaction"]> {
    return verifiedBody(await this[ccc.Proxy.inner].getTransaction(...args), args[0]);
  }

  /**
   * The output of the verified creating transaction, cache first: CCC keys cached
   * transactions by their body's hash, and its own `getCell` would build the cell from a
   * read this wrapper never sees, then cache it.
   */
  public override async getCell(
    ...args: Parameters<ccc.Client["getCell"]>
  ): ReturnType<ccc.Client["getCell"]> {
    const outPoint = ccc.OutPoint.from(args[0]);
    const { txHash } = outPoint;
    let body = this.bodies.get(txHash);
    if (body === undefined) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- a ccc.Proxy.Base subclass has Client.prototype in its runtime chain, but the rule cannot see through the mixin's intersection-typed base.
      body = cacheFirstTransaction(this, txHash);
      this.bodies.set(txHash, body);
    }
    const output = (await body)?.transaction.getOutput(outPoint.index);
    return output === undefined
      ? undefined
      : ccc.Cell.from({
          outPoint,
          cellOutput: output.cellOutput,
          outputData: output.outputData,
        });
  }

  public override async getCellWithHeader(
    ...args: Parameters<ccc.Client["getCellWithHeader"]>
  ): ReturnType<ccc.Client["getCellWithHeader"]> {
    const result = await this[ccc.Proxy.inner].getCellWithHeader(...args);
    ccc.apply(verified, result?.header);
    return result;
  }
}

/**
 * A transaction read from `client`'s cache first, then the node, which records it for the
 * next read. A verified client checks the node's body; the cache hit is hashed here, since
 * CCC's own cache keys bodies by their hash but a consumer's need not.
 */
export async function cacheFirstTransaction(
  client: ccc.Client,
  txHash: ccc.Hex,
): Promise<ccc.ClientTransactionResponse | undefined> {
  return (
    verifiedBody(await client.cache.getTransactionResponse(txHash), txHash) ??
    (await client.getTransaction(txHash))
  );
}

/** The response when its body hashes to the hash asked for, else throws. */
function verifiedBody(
  response: ccc.ClientTransactionResponse | undefined,
  txHash: ccc.HexLike,
): ccc.ClientTransactionResponse | undefined {
  const asked = ccc.hexFrom(txHash);
  if (response !== undefined && response.transaction.hash() !== asked) {
    throw new Error(`Transaction ${asked} was answered with a body of another hash`);
  }
  return response;
}

/** The header when its fields hash to the hash it carries, else throws. */
function verified(header: ccc.ClientBlockHeader): ccc.ClientBlockHeader {
  const computed = headerHash(header);
  if (computed !== header.hash) {
    throw new Error(`Header ${header.hash} carries the fields of ${computed}`);
  }
  return header;
}

/**
 * The hash of a header as the chain computes it: blake2b over the header struct, each
 * number little-endian, in declaration order, the nonce last.
 */
export function headerHash(header: ccc.ClientBlockHeader): ccc.Hex {
  const { dao } = header;
  return ccc.hashCkb(
    ccc.numLeToBytes(header.version, 4),
    ccc.numLeToBytes(header.compactTarget, 4),
    ccc.numLeToBytes(header.timestamp, 8),
    ccc.numLeToBytes(header.number, 8),
    ccc.numLeToBytes(header.epoch.toNum(), 8),
    header.parentHash,
    header.transactionsRoot,
    header.proposalsHash,
    header.extraHash,
    ...[dao.c, dao.ar, dao.s, dao.u].map((field) => ccc.numLeToBytes(field, 8)),
    ccc.numLeToBytes(header.nonce, 16),
  );
}
