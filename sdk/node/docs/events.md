# Bot Events

The journal is the only record the bot keeps: one JSON event per stdout line, a `bot.*` type each. One `runId` is one turn, so grouping by it replays what each turn saw, decided and sent. There's no second store to reconcile. A failed turn leaves nothing to clean up.

Each event carries `chain`, `runId`, an ISO `timestamp` and its `type`. `runId` is the start time and pid of the process, then the number of the turn. Balance and fee amounts are decimal strings, so large on-chain values keep their precision. The contract is this stream of records, not a file path: under systemd it's the journal of the unit, elsewhere wherever stdout goes.

## The nine types

Each event carries what's new at its step:

- `bot.turn.started`
- `bot.chain.preflight`
- `bot.state.read`
- `bot.decision.skipped`
- `bot.transaction.built`
- `bot.transaction.sent`
- `bot.transaction.committed`
- `bot.transaction.unresolved`
- `bot.turn.failed`

A decision follows the `bot.state.read` line it judged. The planned fee and shape of a sent transaction are in `bot.transaction.built`. One turn emits at most six: a skip ends the turn after `bot.decision.skipped`. A failure ends it at `bot.turn.failed` in place of the rest.

## Order directions

Directions in logs are the direction of the on-chain order owner, not of the bot inventory. Matching `ckb-to-ickb`, the bot spends iCKB to receive CKB. Matching `ickb-to-ckb`, it spends CKB to receive iCKB. So matcher allowance steps are in the asset the bot spends.

## Preflight

`bot.chain.preflight` carries the recommended address, the primary lock and the RPC endpoint identities. It's emitted once the genesis hash of the node matches the chain, before any signing. A process opens with `bot.turn.started`, then this event.

A preflight with no `bot.turn.failed` before it follows an exit that logged nothing: the six-hour exit, the runtime limit of the unit, a stop or a kill. A configuration failure exits before any event, writing only to stderr. The systemd lines in the journal tell these apart. Endpoint identity is protocol, hostname and port only ([runtime config](runtime_config.md#the-rpc-list)).

## State and decisions

`bot.state.read` groups what the turn read:

- **`chainTip`:** the block the read is priced at, the parent of the tip.
- **`exchangeRatio`, `depositCapacity`, `feeRate`:** the sampled conditions, the fee rate after the [cap](runtime_config.md#the-fee-cap).
- **`balances`:** CKB and iCKB available now, pending CKB, total equivalent CKB, matchable CKB, cell count.
- **`counts`:** orders, receipts, withdrawals, pool deposits.

The cell count and the receipt count are the share offered to this transaction, the largest first, not the whole account.

`bot.decision.skipped` and `bot.transaction.built` carry the evaluation in `decision`:

- **`match`:** reason, candidate count, count of profitable whole fills, mining fee per fill, shuffle seed, matched order outpoints. The reason is `matched`, `no_market_orders`, `no_gain` or `unfunded_gain`. The last means profitable fills exist but the balances can't pay them.
- **`rebalance`:** the deposit reason (`low_ickb` or `ring_coverage`), the withdrawal candidates with the stress flag, the compact ring summary.
- **`core`:** the completed choice (`none`, `deposit` or `withdraw`) with its candidate attempts.
- **`actions`:** counts, the withdrawal requests among them. With `networkFee` and `transactionShape`, it describes the result.

The `reason` of the event explains a skip: `no_actions` (no match, collection, fundable rebalance or liquid cell away from the primary lock) or `no_fundable_candidate` (every candidate failed to complete). A skip ends the turn. The next turn reads the chain again. A built transaction whose `actions` are all zero moves liquid cells to the primary lock, such as [those of another key](runtime_config.md#changing-the-key). The [reserve is a sizing line](policy.md#why-the-reserve-isnt-a-final-check), not a check on the completed transaction.

## Sends and commits

`bot.transaction.sent` carries the local hash, the elapsed time and `outcome`: `broadcasted`, or `broadcast_ambiguous` with the failure of the first broadcast as `error`, an answer that was unclear or a refusal. Either way the bot follows that hash, one step every 10 seconds, until the first step past two minutes. A commit ends the turn at once, as does any failure, with `bot.turn.failed`. `bot.transaction.committed` carries the hash and the elapsed time. `bot.transaction.unresolved` carries the hash of a transaction still pending with no failure at two minutes: the turn ends normally. The next one rebuilds on schedule.

`bot.turn.failed` carries the name, message, stack, cause chain and public enumerable fields of the error. Send evidence includes fields such as `code`, `data`, `outPoint`, `currentFee` and `leastFee`. Any other step fails the turn with `Transaction <hash> <status or reason>`, the step as its cause: `inputs-pending`, `not-signed` or `expired` (nothing sent), `rejected` (the reason the node recorded, or its refusal, as the cause of the step), `abandoned`, or `pending` with a read or a re-send that failed. Transaction, script and cell data that holds no secret may be logged when useful.

The node refusals the bot meets in stale-state races, such as an input already spent or replaced in the pool, show in that evidence. The bot doesn't classify any of them: every failure exits `1`, then the restarted process builds from fresh state rather than sending the same transaction again.

## What never gets logged

The bot never prints a private key, signer or secret to events, errors, stdout or stderr; the tests check that with a canary key. An RPC URL reaches the journal only as protocol, host and port, except where a transport error quotes it, which the [runtime config](runtime_config.md#the-rpc-list) accepts for free-tier keys. The exact deposit sample isn't kept, so the journal alone can't rebuild it.

## Queries

Over the journal of the unit saved as one JSON line per event (a saved stdout stream works the same):

```bash
EVENT_FILE=$(mktemp) && journalctl --user -u ickb-bot-testnet.service -o cat | grep '^{' > "$EVENT_FILE"
jq -r '.type' "$EVENT_FILE" | sort | uniq -c
jq -c 'select(.type == "bot.chain.preflight") | {timestamp, chain, identity}' "$EVENT_FILE"
jq -c 'select(.type == "bot.decision.skipped") | {timestamp, chain, runId, reason, actions: .decision.actions}' "$EVENT_FILE"
jq -c 'select((.type == "bot.decision.skipped" or .type == "bot.transaction.built")) | {timestamp, reason, actions: .decision.actions, match: .decision.match, rebalance: .decision.rebalance, core: .decision.core}' "$EVENT_FILE"
jq -c 'select(.type | startswith("bot.transaction.") and . != "bot.transaction.built") | {timestamp, type, txHash, outcome, elapsedMs}' "$EVENT_FILE"
jq -c 'select(.type == "bot.turn.failed") | {timestamp, chain, runId, error}' "$EVENT_FILE"
jq -sc 'group_by(.runId) | sort_by(.[0].timestamp)[] | {runId: .[0].runId, events: map({(.type): del(.type, .runId, .chain)}) | add}' "$EVENT_FILE"  # one object per turn, its events keyed by type
```
