# Words to Show Users

Show users the words of the [iCKB DApp](../../interface/README.md), the app behind ickb.org, so someone moving between apps that integrate iCKB meets one vocabulary. Each word below is what the DApp shows or what its docs call the concept. Where the DApp shows nothing yet, the row takes the word of [NervDAO](https://github.com/ckb-devrel/nervdao), the first app to show the concept. The SDK names are for code, not for the screen.

| Concept                       | Show users                              | Avoid                          | SDK name                                                            |
| ----------------------------- | --------------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| CKB into iCKB                 | CKB to iCKB                             | Deposit                        | `"ckb-to-ickb"`                                                     |
| iCKB back into CKB            | iCKB to CKB                             | Withdraw                       | `"ickb-to-ckb"`                                                     |
| A conversion                  | conversion, request conversion          | swap                           | `buildConversionTransaction`                                        |
| The direct part               | converts at a fixed time                |                                | `conversionKind: "direct-plus-order"`                               |
| The order a bot fills         | converts when a bot fills it            | Active Orders                  | `conversionKind: "order"`                                           |
| Funds still converting        | converting                              | Pending                        | `pendingOrders`, `pendingWithdrawals`                               |
| A withdrawal maturing         | converting                              | Pending                        | `pendingWithdrawals`                                                |
| When funds come back          | Ready: now, Ready: in 3 days            |                                | `estimatedMaturity`, `datesOf` `readyAt`                            |
| Funds collectable now         | collectable; converted funds            | Available, Ready (as a status) | `hasCollectable`, `receipts`, `readyWithdrawals`, `availableOrders` |
| Collecting those funds        | collect converted funds                 | Extract                        | amount `0n`, `conversionKind: "collect-only"`                       |
| Balance held                  | in wallet                               | Available                      | `ckbNative`, `ickbNative`                                           |
| Balance converting            | converting                              | Pending                        | `ckbBalance - ckbNative`, `ickbBalance - ickbNative`                |
| Most one transaction converts | Max                                     |                                | `ckbConvertible`, `ickbConvertible`                                 |
| Order fee                     | order fee                               |                                | `quoteConversion` `ckbFee`                                          |
| Network fee                   | Fee; network fee next to an order fee   |                                | `plannedFee`                                                        |
| Cell space of an order        | cell space, returned when collected     |                                | `orderOccupiedCapacity`                                             |
| The pool                      | pool                                    |                                | `poolDeposits`                                                      |
| Pool iCKB total               | Total Liquidity                         |                                | `poolIckb`                                                          |
| Pool CKB total                | Pool Balance, compensation included     |                                | `poolCkb`                                                           |
| APY                           | APY; iCKB earns Nervos DAO compensation | interest, NervosDAO            | `apyPercent`                                                        |
| History                       | History                                 |                                | `readHistory`                                                       |
| A transaction on chain        | Transaction confirmed                   | committed                      | `"committed"`                                                       |
