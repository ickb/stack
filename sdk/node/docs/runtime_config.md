# Runtime Config

The bot reads four environment variables. The generator reads `STIMULUS_CHAIN`, `STIMULUS_RPC_URL` and `STIMULUS_PRIVATE_KEY_FILE` the same way ([generator](generator.md)).

## The variables

- **`BOT_CHAIN`:** `testnet` or `mainnet`.
- **`BOT_RPC_URL`:** one or more HTTP(S) or WebSocket RPC URLs, comma-separated with no spaces. They're the only endpoints. Each must serve the indexer calls `get_cells` and `get_transaction_proof`. Userinfo, whitespace and control characters are refused ([the RPC list](#the-rpc-list)).
- **`BOT_PRIVATE_KEY_FILE`:** the absolute path of a mode `0600` file holding only signing keys ([the key file](#the-key-file)).
- **`BOT_MAX_FEE_RATE` (optional):** the most the bot plans to pay per kB, in shannons, at least 1000, the default node admission floor ([the fee cap](#the-fee-cap)).

An invalid value fails with `Invalid env <NAME>`. The value itself never appears.

## The RPC list

List the node the operator runs beside providers such as a free-tier Ankr or GetBlock endpoint. Each process shuffles the list. CCC moves to the next URL only when a request fails in transport or gets a non-2xx HTTP status, then stays there. A node that answers with a JSON-RPC error, which CKB sends under HTTP 200, or a stale tip doesn't move it: it fails the turn instead. With two nodes, a restart starts on the other one time in two, more often with more nodes.

The list is required, even with only public nodes: the CCC public pool keeps a fixed order the shuffle can't reach. List one URL per node: two URLs of one node only make it the start more often.

The shuffle keeps a node answering badly from failing every restart from the same first URL. The cost: the node the operator runs no longer takes most of the load, so provider quotas are spent in proportion.

The SDK verifies what it reads: every header against its hash. A tip whose parent is more than five minutes behind the host clock, the slack of the bot policy, fails the turn.

The journal names each endpoint by protocol, hostname and port only, never its path, query or fragment, where providers put API keys. The `rpcEndpoints` field lists them in the order the process uses. Transport errors are logged whole, so they may quote a URL. A free-tier provider key there costs at most its quota, which the operator accepts. A key worth more needs its own review of that output boundary first.

## The key file

The file holds signing keys only, one per line, each as lowercase `0x` plus 64 lowercase hex characters:

- **First line:** the primary key. Its lock receives change. Its CKB pays fees.
- **Later lines:** other keys the bot signs for. Turns move their cells to the primary lock ([changing the key](#changing-the-key)).
- **Whitespace:** ignored around each line, as are blank lines at either end, such as the final newline of an editor. A blank line between keys or a repeated key is refused.

The path must be absolute: pnpm runs the script from the package directory, so a relative path would name a different file depending on how the bot started.

The key lives in a file rather than a variable because unit files, `systemctl show` and every child process expose environment values.

## Changing the key

To move the bot to a new key, put the new key on the first line of its key file, keep the old key on a later line, then restart the unit. This writes a new random key above the old ones; a missing file stops it before the move:

```bash
KEY=~/.config/ickb-bot/testnet.key
(umask 077 && { printf '0x%s\n' "$(openssl rand -hex 32)"; cat "$KEY"; } > "$KEY.new" && mv "$KEY.new" "$KEY")
systemctl --user restart ickb-bot-testnet.service
```

Back up the new key as the [first one](deployment.md#the-key). Its address is in the next `bot.chain.preflight` line.

Each transaction then spends the plain CKB and iCKB cells of the other keys too. It also collects their receipts and matured withdrawals. The change goes to the primary lock. A liquid cell at any lock but the primary one is a reason to send on its own, so the next fundable turns move them, one transaction share at a time. The primary key pays the fees, so an old key holding only iCKB still moves. A withdrawal still converting at an old key moves once it matures and is collected.

An emptied key can stay in the file: its lock costs one empty scan per turn. Its explorer page shows when the lock is empty. The bot reads only the lock of each key, never its [anyone-can-pay addresses](../../docs/state_read.md#anyone-can-pay-addresses), so a cell there stays put. While an old key still holds cells, each transaction spending them carries one more signature check.

## The fee cap

The bot plans at the fee rate the node samples, capped at `BOT_MAX_FEE_RATE`. Nothing can verify that sampled rate. The cap bounds what a node can make the bot pay. It also bounds what a node can make the [match gate](matching.md) refuse by inflating the fee it subtracts.

A mainnet unit sets 1000, since mainnet activity is low. The testnet unit sets none, because the testnet rate moves. The [send](../../docs/signing_and_broadcast.md#before-the-send) refuses a fee above the planned one, measured from verified inputs, so the cap also bounds what the chain takes. `bot.state.read` carries the rate planning uses, which equals the cap when it binds.
