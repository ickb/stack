# Mutation Testing

`pnpm mutate` runs [StrykerJS](https://stryker-mutator.io/) over the source of the four workspaces, as [`stryker.config.json`](../../stryker.config.json) sets it up. It makes one small edit to the code at a time, then reports every edit no test notices. Full coverage only proves the code ran: a guard could still go without a test failing.

The `break` threshold of 100 fails a run on any mutant that survives or that no test covers.

## Full run

A full run takes far longer than the gate, so it runs outside `pnpm check`. It runs once locally, right before the owner merges ([the gate](../../AGENTS.md#the-gate)). It also gates the merge: the merge queue runs it in the required `build` job on the commit that lands, capped at two hours. A survivor removes the pull request from the queue. `--mutate <globs>` narrows a local run while iterating.

The queue is a setting of the repository ruleset "base", outside the tree: merge method merge, one pull request per group, a check timeout above the cap. One per group keeps the release rule in [`ci.yaml`](../../.github/workflows/ci.yaml) right, since it compares each commit on master with its first parent.

Rejected:

- **A full run on every push:** its cost doesn't follow the diff.
- **A full run at release:** it lets master hold a survivor.
- **A scheduled run:** it reports after the merge.
- **A rule for people or agents alone:** they skip it, or run it on every change.
- **A diff-scoped run of only the lines a pull request adds, locally or on every push:** it can't see a pull request that changes only tests, though those tests may stop killing mutants of unchanged code. Nor can it see a deleted guard, since a deleted line makes no mutant, or a condition spanning an unchanged line, since Stryker mutates only code wholly inside a range. Its base, master or the parent commit, can also be picked wrong.

Accepted: the local run costs as much as the one in the queue, little here, where pull requests are large and merges few.

`--incremental` retests only what changed. After an edit to the tests alone it can keep a stale survivor, such as a module-level constant the new test now pins. Final numbers come from a run without it or with `--force`. So `--incremental` is for local iteration only.

## Survivors

A surviving mutant earns the smallest test that kills it, or the deletion of the code it proves dead.

An equivalent mutant, one no input can tell apart from the original, is marked where it occurs with `// Stryker disable next-line <Mutator>: <reason>`. Stryker reads the comment only when it leads the node that starts on the line of the mutant. So a comment placed before `} catch` or `} else if` is ignored: put it inside the condition, or restructure.

## The sandbox

The config names the vitest runner plugin. Stryker looks for plugins beside its own package, where the isolated layout of pnpm puts none.

The bot and generator entrypoints are left out: their tests spawn a process the mutant switch doesn't reach.

In the sandbox the workspace package links still lead to the checkout. A test importing `@ickb/sdk` or `@ickb/testkit` runs the unmutated package. So an SDK mutant meets only the tests that import the SDK by path (its own and those of the Node actors). A test kit mutant meets only its own tests. Such a survivor may still be caught elsewhere.
