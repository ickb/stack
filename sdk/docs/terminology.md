# Words to Show Users

Show users the words of the [iCKB DApp](../../interface/README.md), the app behind ickb.org, so someone moving between apps that integrate iCKB meets one vocabulary. Each word below is what the DApp shows or what its docs call the concept. Where the DApp shows nothing yet, the row takes the word of [NervDAO](https://github.com/ckb-devrel/nervdao), the first app to show the concept. The SDK names are for code, not for the screen.

| Concept                | Show users                                | Avoid                          | SDK name                                                                           |
| ---------------------- | ----------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| CKB into iCKB          | CKB to iCKB                               | Deposit                        | `"ckb-to-ickb"`                                                                    |
| iCKB back into CKB     | iCKB to CKB                               | Withdraw                       | `"ickb-to-ckb"`                                                                    |
| A conversion           | conversion, request conversion            | swap                           | `buildConversionTransaction`                                                       |
| The direct part        | converts at a fixed time                  |                                | `conversionKind: "direct-plus-order"`                                              |
| The order a bot fills  | converts when a bot fills it              | order, Active Orders           | `conversionKind: "order"`                                                          |
| Funds still converting | converting                                | Pending                        | `ckbConverting`, `ickbConverting`, `positions`                                     |
| A withdrawal maturing  | converting                                | Pending                        | `positions` (`"ickb-to-ckb"`)                                                      |
| When funds come back   | Ready: now, Ready: in 3 days              |                                | `readyAt` of a position, `estimatedMaturity` of a build                            |
| Funds collectable now  | collectable; converted funds              | Available, Ready (as a status) | `ckbCollectable`, `ickbCollectable`, `hasCollectable`, `collectable` of a position |
| Collecting those funds | collect converted funds                   | Extract                        | amount `0n`, `conversionKind: "collect-only"`                                      |
| Balance held           | in wallet                                 | Available                      | `ckbNative`, `ickbNative`                                                          |
| Balance converting     | converting                                | Pending                        | `ckbConverting`, `ickbConverting`                                                  |
| Max                    | MAX                                       |                                | `ckbConvertible`, `ickbConvertible`                                                |
| Conversion fee         | conversion fee                            | order fee, bot fee             | `conversionFee`; `quoteConversion` `ckbFee` before the build                       |
| Network fee            | Fee; network fee next to a conversion fee |                                | `plannedFee`                                                                       |
| Cell space of an order | cell space, returned when collected       |                                | `orderOccupiedCapacity`                                                            |
| The pool               | pool                                      |                                | `poolIckb`, `poolCkb`                                                              |
| Pool iCKB total        | Total Liquidity                           |                                | `poolIckb`                                                                         |
| Pool CKB total         | Pool Balance, compensation included       |                                | `poolCkb`                                                                          |
| APY                    | APY; iCKB earns Nervos DAO compensation   | interest, NervosDAO            | `apyPercent`                                                                       |
| History                | History                                   |                                | `readHistory`                                                                      |
| A transaction on chain | Transaction confirmed                     | committed                      | `"committed"`                                                                      |
