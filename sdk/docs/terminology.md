# Words to Show Users

Show users the words of the [iCKB DApp](../../interface/README.md), the app behind ickb.org, so someone moving between apps that integrate iCKB meets one vocabulary. Each word below is what the DApp shows or what its docs call the concept. Where the DApp shows nothing yet, the row says so rather than pick one here. The SDK names are for code, not for the screen.

| Concept                       | Show users                                        | Avoid         | SDK name                                                            |
| ----------------------------- | ------------------------------------------------- | ------------- | ------------------------------------------------------------------- |
| CKB into iCKB                 | CKB to iCKB                                       | Deposit       | `"ckb-to-ickb"`                                                     |
| iCKB back into CKB            | iCKB to CKB                                       | Withdraw      | `"ickb-to-ckb"`                                                     |
| A conversion                  | conversion, request conversion                    | swap          | `buildConversionTransaction`                                        |
| The direct part               | converts at a fixed time                          |               | `conversionKind: "direct-plus-order"`                               |
| The order a bot fills         | converts when a bot fills it                      | Active Orders | `conversionKind: "order"`                                           |
| Funds still converting        | converting                                        | Pending       | `pendingOrders`, `pendingWithdrawals`                               |
| A withdrawal maturing         | converting                                        | Pending       | `pendingWithdrawals`                                                |
| When funds come back          | Ready: now, Ready: in 3 days                      |               | `estimatedMaturity`, `datesOf` `readyAt`                            |
| Funds ready to collect        | converted funds, labeled collectable on a balance | Available     | `hasCollectable`, `receipts`, `readyWithdrawals`, `availableOrders` |
| Collecting ready funds        | collect converted funds                           | Extract       | amount `0n`, `conversionKind: "collect-only"`                       |
| Balance held                  | in wallet                                         | Available     | `ckbNative`, `ickbNative`                                           |
| Balance converting            | converting                                        | Pending       | `ckbBalance - ckbNative`, `ickbBalance - ickbNative`                |
| Most one transaction converts | Max                                               |               | `ckbConvertible`, `ickbConvertible`                                 |
| Order fee                     | order fee                                         |               | `quoteConversion` `ckbFee`                                          |
| Network fee                   | Fee                                               |               | `plannedFee`                                                        |
| Cell space of an order        | cell space, returned when collected               |               | `orderOccupiedCapacity`                                             |
| The pool                      | pool                                              |               | `poolDeposits`                                                      |
| Pool totals                   | not shown yet                                     |               | `poolCkb`, `poolIckb`                                               |
| APY                           | not shown yet; iCKB earns NervosDAO compensation  | interest      | `apyPercent`                                                        |
| History                       | not shown yet                                     |               | `readHistory`                                                       |
| A transaction on chain        | Transaction confirmed                             | committed     | `"committed"`                                                       |
