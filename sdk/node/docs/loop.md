# The Bot Loop

The bot is one long-lived process that gets restarted often, so nothing it holds goes stale for long. It connects once, then runs a turn every ten minutes, measured from the start of the previous turn. It stops when a turn fails or when the process is six hours old:

- **A failure:** exits `1`.
- **Six hours:** exits `0` right after a turn, so a send is never cut short.
- **Either way:** the unit sets `Restart=always`, so systemd starts a clean process ten minutes later. The fresh process also picks up an updated checkout.

A turn never holds. An underfunded account skips turn after turn until it's funded.

## Why ten minutes

Ten minutes leaves four turns in each forty-minute window in which the bot can request a withdrawal. An order then waits five minutes on average for a match. Users converting enough to wait for deposits already wait hours.

## The warm cache

The process keeps the CCC cache across turns, so a turn rescans the cells but takes headers and transaction bodies from the cache. Every entry is checked against its hash, so a wrong one can only refuse or skip.

One case remains. A header one endpoint invented under its own hash passes the check, and the bot reads it again every turn. It can make the bot skip a ready withdrawal until the process ends. That's the price of a warm cache.

The bot's cache keeps no pending marks ([`BotCache`](../src/bot/cache.ts)). Its next turn rebuilds over the inputs of a send still pending, its fee bump, and the commit refuses inputs the cache marks pending ([the client cache](../../docs/signing_and_broadcast.md#the-client-cache)). The accepted cost: CCC no longer skips the bot's own pending inputs. The bot reads its cells through the SDK's scans, and spending them again is the bump. Rejected: clearing the cache after an unresolved send or every turn, which drops the cached transaction bodies, so more node reads; marking the bump's own inputs usable before each commit, precise but a step to remember; replacing the method on the instance at runtime.

## Why six hours

A process that never fails keeps whatever no failure clears: a fallback endpoint it stays on while that node lags, a cached invented header, or a node whose indexer stopped, which only hides new orders. Six hours bounds that with four cold turns a day.

The unit also sets `RuntimeMaxSec=7h`, a backstop for a turn that never ends, such as a node paging forever. The accepted cost is a stall of up to seven hours.

## Withdrawals and the restart cost

The bot selects deposits whose claim is 20 to 60 minutes out, then sends while 15 minutes remain. A fresh tip read after signing refuses a request that's too late, since committing after the claim locks the deposit for another cycle.

The bot follows each commit for two minutes after the send, so its journal joins a send to its commit. A transaction still pending at the first step past that ends the turn as `unresolved`. The budget is checked per step, not by a timer: a read in flight waits at most [`RPC_TIMEOUT_MS`](../src/shared/chain.ts) per endpoint, and a failed one ends the turn. The next turn rebuilds from committed state in any case, which can repair a dropped request or replace a pending one that pays enough more.

A failure exits, then the next turn starts 10 to 12 minutes after the send. So a request selected with its claim less than about half an hour out can't be requested again after a failure. That deposit waits a cycle: the accepted cost of the restart cadence.
