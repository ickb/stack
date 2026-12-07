# Coverage

Tests run every statement, branch, function and line of `sdk/src` and `sdk/node/src`, as [`vitest.config.mts`](../../vitest.config.mts) requires. Nothing under `sdk/` can opt a branch out: ESLint rejects a coverage-ignore comment.

The bot and generator entrypoints are left out of imported-module coverage, since their tests spawn them where V8 coverage can't see. The sampler entrypoint is imported with its sampling mocked, so it's covered.

The bot fixture uses the real SDK builders, so their constraints stay visible. The [test kit](../../testkit/README.md) holds the shared doubles and the contract oracle.
