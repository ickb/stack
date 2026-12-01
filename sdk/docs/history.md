# History

`readHistory(signer)` lists the conversions of the account, newest first, as an async generator of `{ txHash, timestamp, direction, amount }`, one per transaction. `timestamp` is the block timestamp, in unix ms. `amount` is what the account put in, in the source unit, summed over the parts the transaction made for the account:

- **CKB to iCKB:** each deposit's whole capacity, the free capacity its receipt records plus the 82 CKB the deposit cell occupies, and the CKB the minted order offers. That is the amount the conversion was built for.
- **iCKB to CKB:** each withdrawal request's iCKB, its free capacity valued at its deposit header as the pool deposit it withdrew was (the soft-cap discount included), and the iCKB the minted order offers. The request records its deposit's block, whose header is read once per block, verified and cached.

Neither counts the conversion's [cell space](projection.md#cell-space): its build shows it apart from the amount, and collecting returns it.

The parts are summed because an app shows a conversion, not its parts: summing them in the app showed the direct part of one conversion as a separate withdrawal. A transaction that made none of these for the account, or parts of both directions (a dual-ratio order among them), is skipped: the SDK builds no such conversion, and an app couldn't label it. A `for await` that breaks stops the reads, so a page of history costs only that page.

The list includes the conversions still ongoing, which `state.positions` shows under the same `txHash`. An app that lists only completed ones skips those entries at render, against the state it draws the positions from, and reads the history right after that state. The history then runs ahead of the state only by the gap between the two reads: a conversion committed in that gap shows as completed until the next state read. Read on a schedule of its own, it would run ahead by as long as the two schedules drift apart. The read takes no state for this on purpose, so the app decides when to read it. An entry's `timestamp` is when the conversion was requested; the history lists no collections, so a completed list is ordered by request.

## One scan

Every user conversion mints a limit order ([always an order](transaction_completion.md#always-an-order)), whose master sits at the lock of the user. So one index scan per account lock finds them all: the transactions that touched a cell at that lock typed by the order script, newest first. The locks of the signer are asked again on each call, as `readState` asks them.

A record whose matched cells are all inputs only spent masters at that lock: a collection or a melt. It's dropped from the stream of its lock without reading anything. For the others, the transaction is read cache first then checked against its hash, as the order scan reads the one of a master. Each header, of the block or of a deposit, is read once per block, shared within the call.

The scans run one per lock, merged lazily: the newest head, by block number then transaction index, goes next. A stream is asked for more only once its head is consumed. A transaction two locks of the account share comes from both streams in a row, kept once. The input-only records go before the merge, so a melt at one lock can't hide the mint the same transaction placed at another.

## Outputs only

Amounts come from what the transaction created, only from outputs at the locks of the account. A cell at another lock never counts: a deposit locked by iCKB Logic is counted through its receipt, and the receipt of another account in the same transaction not at all. Inputs aren't valued: reading them would cost a read per spent cell, while the own outputs of a conversion already say what it did.

## Known gaps

The history lists conversions, not every movement of funds:

- **Fills:** the bot fills an order by spending it, then creating its next state. The master of the user isn't touched, so the fill isn't listed.
- **Collections and claims:** a transaction that only melts orders, completes receipts or claims withdrawals only spends what the account holds.
- **Fees and transfers:** plain CKB or iCKB sent in or out, or the fees paid, aren't conversions.
- **Older conversions:** before 9003, two user transactions on mainnet converted without an order (one deposit, one withdrawal request). They left no master, so they aren't found. Every other order-less one was the own transaction of the bot.

The index records of the node are its claim: see [node trust](node_trust.md#history). The list is for display.
