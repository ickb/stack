# Confirmation

A commit is a sequence of steps, one per `next()`. After `sent`, each step waits what's left of 10 seconds since the previous one, then reads the status once. `committed` and every `ok: false` step are last. The commit holds no timer between steps, so a `break` in the caller stops watching, never the transaction.

## Each step

- **`committed`:** on chain, at depth zero.
- **`pending`:** the node holds the transaction, or doesn't know it yet. A `cause` is a read or a send that failed during this step: after the broadcast nothing throws, since the outcome exists on chain.
- **`rejected`:** the node recorded a rejection, or refused the send and still doesn't know the transaction. Its `cause` says why: the refusal, or CCC's `ErrorClientBase` of the recorded reason, the reason's description its message and the reason as the node gave it its `data`.
- **`abandoned`:** no node acknowledged the transaction before a fresh tip reached the send deadline of its withdrawals. It's no longer sent, but it may still land.

Until a node acknowledges the transaction, the commit sends the same signed bytes again at each step. Once acknowledged, it's only watched.

## When it ends

Under the default CKB configuration, an acknowledged transaction ends committed or recorded rejected: the node records one it expires, evicts or sees spent by a conflict. A `break` in the caller bounds the cases that don't end:

- a node that keeps answering pending;
- an acknowledged transaction lost without a record;
- a send that never gets an answer, for a transaction without a deadline.

A fallback client whose backends disagree can still end wrong: one backend can answer `rejected` while another commits the transaction.
