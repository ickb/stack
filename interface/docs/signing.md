# Signing and confirmation

The preview is a real transaction. A click freezes it. From then the app stays busy until the chain decides: once signed, the outcome already exists on chain.

## Preview

A preview completes a real transaction, so it follows the amount only after a short pause in editing.

Clicking the action freezes the draft, refreshes the wallet state, then rebuilds before asking for a signature. A state read or preview build still under way at the click is cancelled, so its result never lands under the attempt. Withdrawal timing uses [`WALLET_LOCK_UP`](../../sdk/src/dao.ts), whose wider margins allow for a wallet popup left open. The SDK checks a fresh epoch deadline after signing.

## After the send

From the click to the last step of the commit, the app is busy and the draft stays frozen. Once the rebuilt preview is frozen for signing, the action reads "Waiting for signature..." until the wallet signs, then "Confirming...". There's no cancel and no timeout; a page reload is the only way out. After signing, a user doesn't cancel a transfer halfway, as with a bank transfer: the outcome already exists on chain, so the app holds until the chain decides. Every case that could hold it forever is rare enough that a reload is the escape ([when a commit ends](../../sdk/docs/confirmation.md#when-it-ends)); the hash shows from the send, so a reload can still find the transaction on the explorer. Each step:

- **sent or pending:** the message says it waits for confirmation and ends on the hash. A cause on either step, what the first send got instead of a clear acceptance or a read or send that failed, is logged and the message says confirmation is retried.
- **committed:** the app invalidates the account query, clears the draft and releases the preview at once, so the account refreshes and the form is free. "Transaction confirmed" with the hash stays as the last attempt's outcome.
- **another transaction confirming:** a send through the same client spent an input after the rebuild, so the SDK stopped before the wallet asked. Nothing was signed; "Another transaction is confirming" shows and the preview is released to rebuild once that send settles.
- **declined signature:** the preview is released and the draft returns as it was; nothing was sent. "Not signed: {cause}" shows the cause as it came, the innermost message where one error wraps another, and the cause is logged, for a connector that failed to sign and for a decline alike: whatever a user reports reaches a developer who can read it, and seeing "Not signed: User rejected" right after pressing Reject is harmless. The two can't be told apart: CCC has no shared code for a decline. Rejected: matching the wallet's message text, which breaks when a wallet rewords or translates it.
- **expired:** the conversion's deadline passed while the wallet was open. Nothing was sent; the preview is released to rebuild.
- **abandoned:** the conversion's deadline passed before the network took the transaction, so it won't be sent again. It may still confirm: check it on the explorer.
- **rejected:** the app shows the cause and the hash, then releases the unchanged form for editing.

The hash shows once the transaction is sent and on every outcome after, at the end of the message, linked to the explorer of the wallet's network. Only that trailing hash links: a node's rejection reason can name other hashes, such as an out point's.

## Outcome messages

The last attempt's outcome, a failure or a confirmation, stays visible until another attempt starts or the draft changes; a confirmation belongs to the draft the reset leaves, so it stays until the next edit. A confirmation shows without the warning sign. The status uses one reserved line, not a second failure row that would move the form.

## Unverified

Real Rei wallet behavior when completion tries several candidate prefixes remains unverified: the automated completion tests don't establish whether that wallet prompts again.
