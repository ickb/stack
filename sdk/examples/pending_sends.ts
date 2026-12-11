import { ccc } from "@ckb-ccc/core";
import { ickb } from "@ickb/sdk";

// Your own sends still pending; delete each once it commits or the node drops it.
const pending = new Map<ccc.Hex, ccc.Transaction>();

/** Puts the marks of your pending sends back after the SDK clears the cache. */
class RemarkingCache extends ccc.ClientCacheMemory {
  public override async clear(): Promise<void> {
    await super.clear();
    await this.markTransactions(...pending.values());
  }
}

export const client = ccc.ClientPublicTestnet.open({
  cache: new RemarkingCache(...ickb.CACHE_SIZES),
}).value;

export async function send(signer: ccc.Signer, tx: ccc.Transaction): Promise<ccc.Hex> {
  // The signed bytes: preparing can add cell deps, which changes the hash and the outputs.
  const signed = await signer.signTransaction(tx);
  const txHash = await signer.client.sendTransaction(signed);
  pending.set(txHash, signed);
  return txHash;
}
