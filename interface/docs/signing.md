# Signing and confirmation

The preview is a real transaction. A click freezes it. From then the app stays busy until the chain decides: once signed, the outcome already exists on chain.

## Preview

A preview completes a real transaction, so it follows the amount only after a short pause in editing.

Clicking the action freezes the draft, refreshes the wallet state, then rebuilds before asking for a signature. A state read or preview build still under way at the click is cancelled, so its result never lands under the attempt. Withdrawal timing uses [`WALLET_LOCK_UP`](../../sdk/src/dao.ts), whose wider margins allow for a wallet popup left open. The SDK checks a fresh epoch deadline after signing.

## After the send

From the click to the last step of the commit, the app is busy and the draft stays frozen. Once the rebuilt preview is frozen for signing, the action reads "Waiting for signature..." until the wallet signs, then "Confirming...". There's no cancel and no timeout; a page reload is the only way out.

After signing, a user doesn't cancel a transfer halfway, as with a bank transfer: the outcome already exists on chain, so the app holds until the chain decides. Every case that could hold it forever is rare enough that a reload is the escape ([when a commit ends](../../sdk/docs/confirmation.md#when-it-ends)); the hash shows from the send, so a reload can still find the transaction on the explorer.

Each step:

- **sent or pending:** the message names the hash and says it waits for confirmation. A cause on either step is logged, not shown ([words to show users](../../sdk/docs/terminology.md)): the commit retries by itself, so the message stays the one of the send.
- **committed:** the app invalidates the account query, clears the draft and releases the preview at once, so the account refreshes and the form is free. "Transaction ‹hash› confirmed." stays as the outcome of the last attempt, followed by "Converting." after a conversion request or "Collected." after a collection.
- **another transaction confirming:** a send through the same client spent an input after the rebuild, so the SDK stopped before the wallet asked. Nothing was signed; the preview is released, and the rebuilt preview shows "Waiting for your previous transaction..." until that send settles.
- **declined signature:** the preview is released and the draft returns as it was; nothing was sent. "Not signed: {cause}" shows the cause as it came, the innermost message where one error wraps another. The app also logs it ([words to show users](../../sdk/docs/terminology.md)).
- **expired:** the deadline of the conversion passed while the wallet was open. Nothing was sent; the preview is released to rebuild.
- **abandoned:** the deadline of the conversion passed before the network took the transaction, so it won't be sent again. It may still confirm: check it on the explorer.
- **rejected:** the app shows the hash, then the message of the cause as a sentence of its own, as it came, never stripped or reworded. It logs the cause, then releases the unchanged form for editing.

Rejected: matching wallet message text to tell a decline from a failed connector, which breaks when a wallet rewords or translates it; CCC has no shared code for a decline.

The hash shows once the transaction is sent and on every outcome after, right after the word Transaction that starts the message, linked to the explorer of the wallet network. It is shortened to its first 6 and last 4 characters (`0x696e…6029`), as in NervDAO, with the full hash in the link title. Only that leading hash links: a node rejection reason can name other hashes, such as the transaction hash in an out point.

## Outcome messages

The outcome of the last attempt stays visible until another attempt starts or the draft changes: a confirmation, a failed state read, a build that threw, or a commit that ended not signed, expired, abandoned or rejected. A confirmation belongs to the draft the reset leaves, so it stays until the next edit. A confirmation shows without the warning sign. The status uses one reserved line, not a second failure row that would move the form.

A refusal of the live state, by the rebuild at the click or as another transaction confirming, isn't stored: the preview shows it and drops it once a poll rebuilds past its cause, where a stored one would outlive it. If the cause clears by the next read, the click seems to do nothing and the user clicks again.

## Unverified

Real Rei wallet behavior when completion tries several candidate prefixes remains unverified: the automated completion tests don't establish whether that wallet prompts again.
