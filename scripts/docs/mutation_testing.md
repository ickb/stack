# Mutation Testing

`pnpm mutate` runs [StrykerJS](https://stryker-mutator.io/) over the source of the four workspaces, as [`stryker.config.json`](../../stryker.config.json) sets it up. It makes one small edit to the code at a time, then reports every edit no test notices. Full coverage only proves the code ran: a guard could still go without a test failing.

The `break` threshold of 100 fails a run on any mutant that survives or that no test covers.

## Full run

A full run takes far longer than the gate, so it runs outside `pnpm check`, when [the gate](../../AGENTS.md#the-gate) says. `--mutate <globs>` narrows it.

`--incremental` retests only what changed. After an edit to the tests alone it can keep a stale survivor, such as a module-level constant the new test now pins. Final numbers come from a run without it or with `--force`. So `--incremental` is for local iteration only: the run before a merge stays full.

## Diff-scoped run

`pnpm mutate:changed [base]` ([`mutate-changed.ts`](../tooling/mutate-changed.ts)) mutates only the lines added since `base`. The default base is where the branch left `origin/master`.

- Whitespace-only changes count as unchanged, so a reformat or reindent doesn't demand tests for logic it didn't touch.
- It keeps the changed files the `mutate` globs of the config select, exclusions included, since a `--mutate` list replaces those globs. Each added hunk goes to Stryker as a line range.
- With nothing left it exits 0 without starting Stryker. Otherwise it runs without `--incremental`.

CI runs it on every pull request against the base tip, as a step of the required `build` job, besides the local run [the gate](../../AGENTS.md#the-gate) asks for, since a local rule alone was once skipped. Its cost follows the diff, so a large pull request pays a slower required check, capped at half an hour.

The full `pnpm mutate` isn't a CI step: its cost doesn't follow the diff, so every push of every pull request would pay it. The accepted tradeoff: a merge can land without it.

## Accepted gaps of the diff-scoped run

- A pull request that changes only tests mutates nothing, though its tests may have stopped killing mutants of unchanged code. A full run catches that.
- A deleted line produces no mutant, so the run says nothing about code whose guard was removed.
- Stryker makes a mutant only for code lying wholly inside one range. A condition or block that also spans an unchanged line isn't mutated, even where it joins an added guard to existing code.
- The [sandbox gap](#the-sandbox) applies to it as to a full run.

## Survivors

A surviving mutant earns the smallest test that kills it, or the deletion of the code it proves dead.

An equivalent mutant, one no input can tell apart from the original, is marked where it occurs with `// Stryker disable next-line <Mutator>: <reason>`. Stryker reads the comment only when it leads the node that starts on the line of the mutant. So a comment placed before `} catch` or `} else if` is ignored: put it inside the condition, or restructure.

## The sandbox

The config names the vitest runner plugin. Stryker looks for plugins beside its own package, where the isolated layout of pnpm puts none.

The bot and generator entrypoints are left out: their tests spawn a process the mutant switch doesn't reach.

In the sandbox the workspace package links still lead to the checkout. A test importing `@ickb/sdk` or `@ickb/testkit` runs the unmutated package. So an SDK mutant meets only the tests that import the SDK by path (its own and those of the Node actors). A test kit mutant meets only its own tests. Such a survivor may still be caught elsewhere.
