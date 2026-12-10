# iCKB DApp

The iCKB DApp behind [ickb.org](https://ickb.org): turn CKB into iCKB and back from any CCC wallet, right in the browser!!

CCC connects the wallet. [`@ickb/sdk`](../sdk/README.md) plans, completes and sends each conversion. The app names everything with the SDK [words to show users](../sdk/docs/terminology.md), so users meet the same terms in every app.

## Run locally

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm --filter ./interface dev
```

For a production bundle:

```bash
pnpm --filter ./interface build
```

Both use the workspace SDK source directly: no SDK `dist/` build needed.

## Release

Merging a version change of `interface/package.json` to `master` deploys ickb.org: CI builds `interface/dist` again from a fresh checkout, then publishes it to GitHub Pages with the files under `public/` as they are. A failed run leaves the previous site live.

## Docs

- [Wallet session](docs/wallet_session.md): chain choice, signers, the account address, who owns the attempt.
- [Converting and collecting](docs/converting.md): dates, quotes, order price, what each transaction collects.
- [Balances](docs/balances.md): what each figure counts, Max, the amount field, rounding, dust orders.
- [Signing and confirmation](docs/signing.md): preview, freeze, sign, watch.
- [Layout](docs/layout.md): what goes where on screen, the snapshots that pin the look.
