# Worth Curve Headers

`worth_curve_headers.ts` holds real block headers, four per chain across its life, exactly as the `get_header_by_number` RPC answered them. The `worthCurve` tests in [`../udt.ts`](../udt.ts) check the curve against each one's DAO rate, to the accuracy `worthCurve`'s doc states. Each test first recomputes the header's hash, so an edited header fails before it's used.

## Recording

Recorded on 2026-12-07 from `https://mainnet.ckb.dev/` and `https://testnet.ckb.dev/`, read-only:

- **Mainnet:** blocks 5,000,000, 10,000,000, 15,000,000 and 21,000,000, against a tip of 21,201,273.
- **Testnet:** blocks 5,000,000, 10,000,000, 16,000,000 and 23,000,000, against a tip of 23,307,997.

To refresh or extend, read each header and paste its `result` into the chain's list, then run `pnpm exec prettier --write` on the file:

```bash
curl -s -H 'content-type: application/json' \
  -d '{"id":1,"jsonrpc":"2.0","method":"get_header_by_number","params":["0x4c4b40"]}' \
  https://mainnet.ckb.dev/
```

A header's hash names it on chain, so any node, or an explorer, can confirm a recorded one. At recording, the curve's relative error was 0.030% to 0.037% on mainnet and 0.070% to 0.092% on testnet, the mainnet error growing with the chain's age.
