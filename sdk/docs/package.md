# Package Shape

The SDK makes one workflow public: read the state, build, then commit. Everything else stays internal, so every public name is one the SDK can keep under [Epoch SemVer](#versioning).

## One name

The entry exports a single namespace:

```ts
import { ickb } from "@ickb/sdk"; // the whole surface, as in ickb.readState(...)
```

There are no flat named exports, so every call site says which library it uses. The name takes the library name, as CCC does with `ccc`. Amounts are spelled `ickbNative` or `ickbConverting`, so before a dot `ickb` can only mean the SDK.

Besides the workflow, the namespace holds the types its signatures need. The script builders, the deployment configuration, the cell and order types, the matcher and the fill builders stay internal. A third-party filler or market maker runs or forks the [bot](../node/README.md) instead: the SDK doesn't keep a fill API forever. Reopen when a third-party filler asks for one.

## CCC as a peer

The package has one dependency, `@ckb-ccc/core`, declared as a peer. So every CCC object passed in or out comes from the copy the integrator installed. As a regular dependency, two version ranges that resolve apart would install a second copy. A CCC object from one copy then fails `instanceof` against the other.

A second copy can still arrive through a wallet connector. So the SDK recognizes the CCC requestor and the duplicate-send error by shape, not by class.

## Runtime

The SDK targets ES2023: every supported Node, or Safari 16, Chrome 110, Firefox 115 and newer. The TypeScript `lib` holds that floor: [`tsconfig.build.json`](../tsconfig.build.json) checks the SDK source against the ES2023 library, as [`interface/tsconfig.json`](../../interface/tsconfig.json) checks the [iCKB DApp](../../interface/README.md) and its tests, so a newer built-in fails the typecheck. ES2024 would break the older Safari that bundlers still target by default.

A web app should list its browser targets, for example `"browserslist": ["baseline widely available"]`, instead of trusting a bundler default that may be older.

## Versioning

The repository follows [Epoch Semantic Versioning](https://antfu.me/posts/epoch-semver). A breaking change takes the next major version. Consumers like NervDAO pin a version, so a major bump is their signal to check.

The versions start at 9000 only so they sort after the old `1000.x` line of the same package.
