# Rebalancing

The bot holds enough iCKB to serve buyers and enough CKB to serve sellers. After matching, it turns the surplus of one side into the other: a DAO deposit turns CKB into iCKB, a withdrawal turns iCKB back. It also keeps the pool deposits spread over the DAO cycle, so a withdrawal finds CKB close at hand.

The rules read the balances left after matching. What one transaction moves comes from what that transaction is offered, the same Maxes a wallet sees ([limits of one transaction](../../docs/transaction_limits.md)). So the bot never plans more than completion can fund.

## The rules

A deposit has priority among fundable candidates:

- **Deposit:** one cap-sized deposit when iCKB is below 2,000, or when the ring segment holding the tip has less than half its equal share of the pool iCKB ([the ring](#the-maturity-ring)). A refill keeps the 1,000 CKB reserve after it. A coverage deposit also keeps the stress line below.
- **Withdraw:** otherwise, while iCKB exceeds 120,000, withdraw ready surplus deposits, keeping 20,000, earliest claims first. When the deposit can't complete, the bot tries this withdrawal in the same turn.

A refill lands far below the withdrawal line. A withdrawal keeps ten times the refill line, so the two never chase each other.

Both deposit rules read what the node lists, which nothing verifies: the iCKB of the bot and the pool deposits ([`planRebalance`](../src/bot/policy.ts)). A node that hides the pool, or the iCKB of the bot, has the bot deposit every turn, each deposit leaving its occupied capacity to whoever withdraws it. This is accepted: it takes a node the operator listed to lie. The CKB the bot holds bounds the loss. A restart may start on another listed node ([the RPC list](runtime_config.md#the-rpc-list)).

## The stress line

The bot treats one deposit of CKB, its receipt and the reserve included, as the line for stress. Above it, a cap-sized seller arriving at a quiet bot is served at once. A larger order is served in partials as deposits mature.

Under stress, when the CKB in hand plus the requests in flight is under that line, the bot may also withdraw the deposits the ring protects, surplus first. The next matured request restores the line. Taking one can cost its segment coverage for a cycle: the ring is a heuristic, not a liquidity guarantee.

## The maturity ring

The ring splits the DAO cycle into a power-of-two number of segments, one per two deposit caps of pool iCKB. Each occupied segment protects one deposit, its anchor, preferring one that isn't ready. As the pool grows, segments shrink: a doubling splits each one in two. User withdrawal plans skip the anchors too ([building a conversion](../../docs/transaction_completion.md#direct-first)).

The ring counts pool value, not deposits, since a deposit made without iCKB Logic running carries no iCKB. Counting deposits would let zero-value spam multiply the segments. Spam can still take the anchor slot of a segment. The coverage rule then repairs that segment with one deposit per cycle, once the bot has two deposits of CKB spendable.

A zero-value deposit isn't filtered from withdrawals either: withdrawing one returns its occupied capacity. So a flood of them costs a withdrawer only the order fee on the iCKB they displace, far less than it costs its sender.
