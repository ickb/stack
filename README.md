# iCKB Stack

[![CI status](https://github.com/ickb/stack/actions/workflows/ci.yaml/badge.svg?branch=master)](https://github.com/ickb/stack/actions/workflows/ci.yaml)
[![npm version of @ickb/sdk](https://img.shields.io/npm/v/@ickb/sdk?logo=npm)](https://www.npmjs.com/package/@ickb/sdk)
[![Socket score of @ickb/sdk](https://badge.socket.dev/npm/package/@ickb/sdk)](https://socket.dev/npm/package/@ickb/sdk)
[![Coverage: 100% on the SDK and the bot](https://img.shields.io/badge/coverage-100%25_SDK_%2B_bot-brightgreen?logo=vitest)](scripts/docs/coverage.md)
[![Mutation score: 100%](https://img.shields.io/badge/mutation_score-100%25-brightgreen)](scripts/docs/mutation_testing.md)
[![TypeScript: strict](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![Dependency cooldown](https://img.shields.io/badge/dependencies-cooldown-blue?logo=pnpm)](pnpm-workspace.yaml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

iCKB is CKB locked in the Nervos DAO, as a token you can hold and move. It keeps earning the DAO compensation the whole time. Turn it back into CKB whenever you want!

A conversion places an order, which a bot fills. Turning iCKB back into CKB also withdraws from the DAO directly where it can, with no bot needed. So its funds come back later: once a bot fills the order, or on the DAO claim date ([how it works](sdk/README.md#how-it-works)).

This repository is the whole iCKB stack on [CCC](https://github.com/ckb-devrel/ccc):

- [`@ickb/sdk`](sdk/README.md): browser-ready, with CCC as its only dependency.
- [The bot](sdk/node/README.md): it fills orders and keeps the pool deposits spread across the DAO cycle, so withdrawals find CKB close at hand.
- [The iCKB DApp](interface/README.md): the one at [ickb.org](https://ickb.org), every CCC wallet welcome.

Contributors start from the [working agreement](AGENTS.md).

## Convert

```sh
pnpm add @ickb/sdk @ckb-ccc/core
```

One read, then quote, build and commit: sign, send and watch it to its outcome. Every outcome an app should handle comes back as a value, so one exhaustive `switch` is the whole error handling. The [SDK README](sdk/README.md#convert) shows it as code, with the client setup, dates, history and what each outcome means.

Every header and transaction the SDK reads is checked against its hash before anything gets signed. Every transaction stays within what the deployed scripts accept.

## How it stays correct

Every pull request passes [the gate](scripts/README.md#what-the-gate-enforces) and CI before it merges:

- The types are [strict](tsconfig.json). [Lint rules](scripts/README.md#lint-rules) written for this code catch what generic ones miss.
- Tests run every line and branch of the SDK and the bot ([coverage](scripts/docs/coverage.md)). Any small change to the code must make a test fail ([mutation testing](scripts/docs/mutation_testing.md)).
- Code that nothing uses [fails the check](knip.jsonc).
- The SDK never pulls in Node-only code. Each part imports only what it [may](.dependency-cruiser.jsonc).
- Every type the SDK exposes can also be imported ([versioning](sdk/docs/package.md#versioning)).
- A new dependency release waits [a few days](pnpm-workspace.yaml) before it can be installed, so a bad one has time to be caught. A known advisory or a dependency left behind blocks the pull request.

## Licensing

This source code, crafted with care by [Phroi](https://phroi.com/), is freely available on [GitHub](https://github.com/ickb/stack/) and released under the [MIT License](LICENSE).
