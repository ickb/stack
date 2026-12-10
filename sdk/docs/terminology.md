# Words to Show Users

Apps that integrate iCKB show one vocabulary, so someone moving between them meets the same words. Where two apps differ, such as the [iCKB DApp](../../interface/README.md) and [NervDAO](https://github.com/ckb-devrel/nervdao), the clearer word for a user who doesn't know the SDK wins. The SDK names are for code, not for the screen.

| Concept                          | Show users                            | Avoid                          | SDK name                                              |
| -------------------------------- | ------------------------------------- | ------------------------------ | ----------------------------------------------------- |
| CKB into iCKB                    | CKB to iCKB                           | Deposit                        | `"ckb-to-ickb"`                                       |
| iCKB back into CKB               | iCKB to CKB                           | Withdraw                       | `"ickb-to-ckb"`                                       |
| A conversion                     | conversion; request conversion        | swap                           | `buildConversionTransaction`                          |
| Exchange rate                    | exchange rate; Rate for short         |                                | `exchangeRatio`, `quoteConversion`                    |
| Amount received                  | You'll receive                        |                                | `convertedAmount`                                     |
| How a conversion converts        | Via: Bot; Via: Fixed time + bot       | order                          | `conversionKind`                                      |
| When a conversion was requested  | Requested: 3 days ago                 |                                | `createdAt`                                           |
| Conversions not fully collected  | ongoing conversions                   | Active Orders                  | `positions`                                           |
| Funds still converting           | converting                            | Pending                        | `ckbConverting`, `ickbConverting`                     |
| When funds come back             | Ready: in 7 minutes                   |                                | `readyAt`, `isLate`                                   |
| Funds collectable now            | collectable; converted funds          | Available, Ready (as a status) | `ckbCollectable`, `ickbCollectable`, `hasCollectable` |
| Part of a conversion collectable | partially collectable                 | Collectable                    | `collectable: "some"`                                 |
| Collecting those funds           | collect converted funds               | Extract                        | `conversionKind: "collect-only"`                      |
| Balance held                     | in wallet                             | Available                      | `ckbNative`, `ickbNative`                             |
| Max                              | MAX                                   |                                | `ckbConvertible`, `ickbConvertible`                   |
| Conversion fee                   | conversion fee                        | order fee, bot fee             | `conversionFee`                                       |
| Network fee                      | network fee                           |                                | `networkFee`                                          |
| What a conversion costs          | Fee                                   | separate fee rows              | `conversionFee + networkFee`                          |
| Cell space of a conversion       | cell space, returned when you collect |                                | `cellSpace`                                           |
| Cell space collectable now       | cell space, back now                  |                                | `cellSpaceCollectable`                                |
| Total value locked               | TVL, in CKB                           | Total Liquidity, Pool Balance  | `poolCkb`                                             |
| APY                              | APY                                   | interest, NervosDAO            | `apyPercent`                                          |
| Value chart                      | {amount} {unit} worth over time       |                                | `worthCurve`                                          |
| An approximate figure            | `≈`, `~`                              |                                |                                                       |
| Conversions fully collected      | Completed                             |                                | `readHistory` entries not in `positions`              |

Notes on the concepts:

- **A conversion:** Request, for short on a step.
- **How a conversion converts:** Via: Bot, when a bot fills it (`conversionKind: "order"`); Via: Fixed time + bot, when part converts at a fixed time and the rest when a bot fills it (`"direct-plus-order"`).
- **When a conversion was requested:** `createdAt` on a position or a history entry.
- **Funds still converting:** also `collectable: "none"` on a position.
- **When funds come back:** Ready: any moment, once the date has passed; Ready: taking longer than usual, while late. `readyAt` is on a position or a conversion build, `isLate` on a position.
- **Funds collectable now:** also `collectable: "all"` on a position.
- **Part of a conversion collectable:** avoid Collectable while part still converts. `collectable: "some"` is on a position.
- **Collecting those funds:** Collect, for short on a button or a step. In code it's a build of amount `0n`.
- **What a conversion costs:** Fee is one figure, the conversion fee plus the network fee; a tooltip may split it.
- **Total value locked:** the pool deposits with their compensation.
- **APY:** iCKB earns Nervos DAO compensation.
- **An approximate figure:** `≈` between two amounts, spaced (`1 CKB ≈ 0.83 iCKB`) or closed before a converted amount (`≈0.83 iCKB`); `~` closed before a lone figure (`~2.09%`).

In NervDAO, CKB in wallet carries a tooltip, Includes the CKB held in your iCKB cells (in Chinese, 包含您 iCKB 单元中持有的 CKB); the DApp shows none. `ckbNative` counts the capacity of each iCKB cell, 146 CKB or more, so it reads above the plain CKB balance of the wallet.

The outcomes an app shows, of a build, a commit or its own reads, follow the same rule. The checks of the typed amount stay with each app, as do wallet-connection and network words.

The transaction hash, ‹hash› below, shows once the transaction is sent, right after the word Transaction that starts the message, shortened and linked to the explorer: on the waiting message, so a reload can still find it, and on a final outcome: confirmed, rejected, abandoned, or still confirming at the watch limit of an app.

The cause of a sent or pending step is logged, not shown: the commit retries by itself and the transaction may still confirm, so the error would only read as a failure; the cause of an abandoned step repeats one already logged. The cause of a rejected outcome is shown, since the user acts on it, and logged, since the message keeps only its text. The cause of a not-signed outcome, a decline included, is both shown and logged, since a decline can't be told from a wallet that failed ([signing](../../interface/docs/signing.md)): whatever a user reports reaches a developer who can read it. Seeing "Not signed: User rejected" right after pressing Reject is harmless.

| Outcome                                        | Show users                                                      | Avoid                   | SDK name                                          |
| ---------------------------------------------- | --------------------------------------------------------------- | ----------------------- | ------------------------------------------------- |
| Amount below the minimum                       | Enter at least {minimum} {unit}                                 |                         | `"amount-too-small"`, its `minimum`               |
| Amount past the CKB held                       | More CKB than you have                                          |                         | `"insufficient-ckb"`                              |
| Amount past the iCKB held                      | More iCKB than you have                                         |                         | `"insufficient-ickb"`                             |
| iCKB amount past Max, within the balance       | Too much for one transaction                                    | More iCKB than you have | `"exceeds-one-transaction"`                       |
| CKB amount past what the next buy takes        | Enter at most {Max} CKB                                         | More CKB than you have  | `"exceeds-buy-limit"`                             |
| No room for the cells and fee                  | Not enough CKB left for the fee and cell space                  |                         | `"insufficient-capacity"`                         |
| A build or commit over a send still confirming | Waiting for your previous transaction...                        | Pending                 | `"inputs-pending"`                                |
| A preview being built                          | Preparing...                                                    |                         | `buildConversionTransaction` under way            |
| A preview that failed                          | Couldn't prepare the transaction. Retrying...                   | the raw error: log it   | `buildConversionTransaction` throws               |
| Nothing to collect                             | Nothing to collect yet                                          |                         | `"nothing-to-collect"`                            |
| No conversion under way                        | No ongoing conversions                                          | No conversions          | `positions` empty                                 |
| No conversion fully collected yet              | No completed conversions yet                                    |                         | `readHistory` entries all in `positions`, or none |
| State being read                               | Loading your balances...                                        |                         | `readState` under way                             |
| State that failed to load                      | Couldn't load your balances                                     | the raw error: log it   | `readState` or `readHistory` throws               |
| The action while a commit runs                 | Waiting for signature..., then Confirming...                    | Confirm in wallet       | `commitTransaction` under way                     |
| A commit that failed before sending            | Something went wrong. No transaction was sent. Try again later. | the raw error: log it   | `commitTransaction` throws                        |
| Sent, not yet on chain                         | Transaction ‹hash› sent. Waiting for confirmation...            | Pending                 | `"sent"`, `"pending"` without a `cause`           |
| A send or read that failed                     | The same as sent                                                | the raw error: log it   | `cause` of `"sent"` or `"pending"`                |
| Still confirming at the watch limit            | Transaction still confirming. Check it on the explorer.         | Pending                 | `"pending"` past the watch limit                  |
| A transaction on chain                         | Transaction ‹hash› confirmed. Converting.                       | committed               | `"committed"`                                     |
| A signature refused or failed                  | Not signed: {cause}                                             |                         | `"not-signed"`                                    |
| Deadline reached while signing                 | See below                                                       |                         | `"expired"`                                       |
| Deadline reached before the network took it    | See below                                                       |                         | `"abandoned"`                                     |
| A transaction rejected                         | Transaction ‹hash› rejected. {cause}                            |                         | `"rejected"`                                      |

Notes on the outcomes:

- **CKB amount past what the next buy takes:** at a Max of zero, Wait for a bot to fill your converting CKB. Max is `ckbConvertible`.
- **Nothing to collect:** `hasCollectable` is false beforehand.
- **State being read:** Refreshing... on a later read; Loading exchange rate... where the rate is read apart from the state, the header read before `exchangeRatioAt`.
- **State that failed to load:** beside a button that reads again, a Retry button or the action itself. Where the app offers none and retries by itself: Couldn't load your balances. Retrying... For the rate: Couldn't load the exchange rate. Retrying..., likewise, when that header read throws.
- **The action while a commit runs:** Waiting for signature... until the wallet signs, then Confirming..., `commitTransaction` before its first step, then before its last. Also avoid Sign in your wallet... and Confirm the transaction in your wallet.
- **Still confirming at the watch limit:** each app sets the limit.
- **Deadline reached while signing:** Signing took too long. No transaction was sent. Check the new figures and try again.
- **A transaction on chain:** after a collection, `conversionKind: "collect-only"`, Transaction ‹hash› confirmed. Collected.
- **Deadline reached before the network took it:** Transaction ‹hash› wasn't accepted by the network in time. It may still confirm: check it before trying again.
- **A transaction rejected:** the message of the cause is its own sentence, as it came, never stripped or reworded. With no cause, Transaction ‹hash› rejected.
