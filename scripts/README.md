# Scripts

The tooling behind the gate: one command checks the whole tree!

Everything here runs from the root `package.json` scripts. Nothing here ships in a package.

## What the gate enforces

[`CI=true pnpm check`](../package.json) is the gate. It depends on the tree alone. It runs the static lint steps in parallel, then the tests alone, since ESLint on every core slowed the property tests past their timeout. The steps that write `dist` follow one at a time: the SDK build behind the API and package checks, then the interface build. A step that fails fails the gate. The lint suite covers types, format, duplication, unused code, dependency boundaries, the [SDK API](../sdk/docs/package.md#versioning) and package, coverage and ESLint.

Three more runs sit outside it:

- **`pnpm fresh`:** the checks that depend on the date. It runs `pnpm audit`, then checks for outdated dependencies and GitHub Actions, the pnpm and Node pins included. The dependency policy lives in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml).
- **`pnpm mutate:changed`:** mutation testing on the lines a pull request adds.
- **`pnpm mutate`:** the full mutation run.

When each one runs is a rule of the [working agreement](../AGENTS.md#the-gate).

## Lint rules

The custom ESLint rules sit beside their reasons in [`eslint.config.mts`](../eslint.config.mts). [`dependency-cruiser`](../.dependency-cruiser.jsonc) holds the import boundaries. A [dead-member check](tooling/dead-members.ts) finds the class members knip can't see.

## Coverage

The SDK and the Node actors need 100% [coverage](docs/coverage.md).

## Mutation testing

The [mutation testing](docs/mutation_testing.md) page covers both runs, their gaps and how to mark an equivalent mutant.
