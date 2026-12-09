# Monitoring

Neither program carries a notification channel: anything worth attention is a run of turns, which only the journal sees.

## What to alert on

A single `bot.turn.failed` is noise: a DNS or RPC failure ends the process, then the restarted one builds from committed state. Worth forwarding:

- **Silence:** no bot event for twenty minutes.
- **Failures:** a run of failed turns.

A watcher on the same host can't see silence, since it dies with the host. Check silence from another machine over SSH. A Telegram or ntfy URL carries the token, so put the destination in an environment file with mode `0600` next to the key. Let `curl` encode the message:

```bash
# From another host: the newest bot event must be under twenty minutes old.
last=$(ssh "$HOST" journalctl --user -u ickb-bot-testnet.service -o cat -n 50 | grep '^{' | tail -n 1 | jq -r '.timestamp // empty')
[ -n "$last" ] && [ $(( $(date +%s) - $(date -d "$last" +%s) )) -lt 1200 ] \
  || curl -sG --data-urlencode "text=bot silent since ${last:-unknown}" "$ALERT_URL" >/dev/null
```

## Why a unit keeps skipping or failing

Look at the last events and the exit status:

```bash
journalctl --user -u ickb-bot-testnet.service -o cat -n 2000 --no-pager | grep '^{' | jq -c 'select(.type == "bot.decision.skipped" or .type == "bot.turn.failed")'
systemctl --user show ickb-bot-testnet.service -p ActiveState -p Result -p ExecMainStatus
```

## What the journals should show

The reasons of the bot are lossy: any nonempty match is `matched`, whatever was rejected on the way. Some branches need pool or maturity state no order can create. So a missing reason means its precondition never occurred, not that the generator failed. Tally both journals, then read the table:

```bash
BOT=$(mktemp) && journalctl --user -u ickb-bot-testnet.service -o cat | grep '^{' > "$BOT"
STIMULUS=$(mktemp) && journalctl --user -u ickb-stimulus-testnet.service -o cat | grep '^{' > "$STIMULUS"
jq -r 'select(.decision) | .decision.match.reason' "$BOT" | sort | uniq -c
jq -r 'select(.decision) | "\(.decision.core.kind) \(.decision.rebalance.deposit // "-") \(.decision.rebalance.withdrawal.stress // "-")"' "$BOT" | sort | uniq -c
jq -r 'select(.type == "bot.decision.skipped") | .reason' "$BOT" | sort | uniq -c
jq -r 'select(.decision.match.reason == "matched") | "\(.decision.match.partialCount) \(.decision.match.candidates)"' "$BOT" | sort | uniq -c
jq -r '"\(.outcome) \(.draw.kind // "-") \(.draw.direction // "-") \(.skip.reason // "-") \(.collectSkip.reason // "-")"' "$STIMULUS" | sort | uniq -c
```

In the last column, `conversion-not-buildable` with `.collectSkip.conversion` naming the reason is a skipped turn with nothing to collect. Then for each bot variant, its precondition, its evidence and who acts:

- **Profitable match, one or many partials:** payable orders above the ten-fee floor. Evidence: `match.reason` `matched`, `partialCount`. Unattended.
- **Unprofitable or dust-only book:** fee `0` orders only, or dust below ten fees, which the generator collects a turn later. Evidence: `match.reason` `no_gain` with `match.candidates` above zero. Unattended.
- **Gains the balances can't pay:** buyers with no iCKB to serve them, or sellers with no CKB. Evidence: `match.reason` `unfunded_gain`, `match.gains` above zero. Expected: the bot refills by withdrawal or deposit; topping up only serves sooner. When no pool deposit has its claim twenty to sixty minutes out ([the window](deployment.md#the-host-and-its-node)), a withdrawal waits until one does, possibly for hours. The CKB of a buyer can serve the sellers sooner, within the same turn ([matching](matching.md#why-not-search-the-book)).
- **Partial cap:** more live eligible orders than one transaction matches. Evidence: `match.partialCount` `58` with orders left on the book. Operator: stop the bot and lower `RestartSec` of the generator until the orders are live.
- **Empty book:** nothing live. Evidence: `match.reason` `no_market_orders`. Unattended.
- **Deposit:** iCKB under the refill line, or the ring segment of the tip thin with two deposits of CKB spendable ([rebalancing](rebalancing.md#the-rules)). Evidence: `core.kind` `deposit`, `rebalance.deposit` `low_ickb` or `ring_coverage`. Operator: fund or drain the bot, then wait for maturity.
- **Withdrawal requests:** iCKB over the withdrawal line with ready surplus deposits. Evidence: `core.kind` `withdraw`, `actions.withdrawalRequests`, `rebalance.withdrawal`. Operator: fund the bot with iCKB, then wait for maturity.
- **Anchors under stress:** CKB in hand and in flight, reserve included, under the cost of one deposit. Evidence: `rebalance.withdrawal.stress` `true`. Operator: drain CKB from the bot.
- **Nothing fundable:** no core, match or collection completes. Evidence: skip `no_fundable_candidate`, `core.attempts`. Operator: a thin bot.
