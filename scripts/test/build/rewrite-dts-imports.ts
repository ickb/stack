import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const { join } = path;
const rootDir = join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = join(rootDir, "scripts", "tooling", "build", "rewrite-dts-imports.ts");

void test("rewrite-dts-imports rewrites relative .ts declaration specifiers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rewrite-dts-imports-"));
  try {
    const file = join(dir, "index.d.ts");
    await writeFile(
      file,
      [
        'export * from "./sdk.ts";',
        "import type { Cell } from '../cells.ts';",
        "type Lazy = import('./lazy.ts').Lazy;",
        "import './side-effect.ts';",
        "export * from './already.d.ts';",
        "export * from '@scope/pkg.ts';",
        "",
      ].join("\n"),
    );

    const rewrite = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
    assert.equal(rewrite.status, 0, rewrite.stderr);
    assert.equal(
      await readFile(file, "utf8"),
      [
        'export * from "./sdk.js";',
        "import type { Cell } from '../cells.js';",
        "type Lazy = import('./lazy.js').Lazy;",
        "import './side-effect.js';",
        "export * from './already.d.ts';",
        "export * from '@scope/pkg.ts';",
        "",
      ].join("\n"),
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
