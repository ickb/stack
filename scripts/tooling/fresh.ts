// Lists the updates pnpm outdated reports, minus those a newer release quickly replaced;
// the policy and its reasons live in pnpm-workspace.yaml.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Only the numbers and whether a prerelease follows; build metadata never reaches here.
const versionPattern = /^(\d+)\.(\d+)\.(\d+)(-)?/u;

/**
 * Whether a newer stable release on the line of `target` (its major, or its minor for
 * 0.x) was published within `windowMs` after it. A prerelease doesn't count, or a nightly
 * would hold its own line forever.
 */
export function replacedQuickly(
  target: string,
  published: ReadonlyMap<string, number>,
  windowMs: number,
): boolean {
  const t = versionPattern.exec(target);
  const targetTime = published.get(target);
  if (t === null || targetTime === undefined) {
    throw new Error(`No publish time for ${target}`);
  }
  // Unlike ===, includes finds NaN, which Date.parse returns for a date it cannot read.
  if ([...published.values()].includes(NaN)) {
    throw new TypeError(`Unparsable publish time in the release list of ${target}`);
  }
  const [, major, minor, patch, pre] = t;
  for (const [version, time] of published) {
    const n = versionPattern.exec(version);
    const sameLine =
      n !== null &&
      n[4] === undefined &&
      n[1] === major &&
      (major !== "0" || n[2] === minor);
    // Day-precise dates, as Node's, can give a same-day replacement the target's time.
    if (sameLine && time >= targetTime && time - targetTime < windowMs) {
      const order = [
        Number(n[2]) - Number(minor),
        Number(n[3]) - Number(patch),
        pre === undefined ? 0 : 1,
      ].find((difference) => difference !== 0);
      if (order !== undefined && order > 0) {
        return true;
      }
    }
  }
  return false;
}

const run = (command: string, args: string[]): string =>
  execFileSync(command, args, { encoding: "utf8" });

/**
 * The name in a key of pnpm outdated: a package or action pinned at two versions gets a
 * key like `actions/checkout@5.0.1 (github action)`.
 */
export function rowName(key: string): string {
  return key.split(" ", 1)[0]?.replace(/(?<!^)@.*/u, "") ?? key;
}

// pnpm view also serves the Node pin: for node it answers with the Node release index,
// dated by day only.
function releaseTimes(name: string, dependencyType: string): Map<string, number> {
  if (dependencyType === "githubAction") {
    return tagTimes(name);
  }
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- The registry's time field, version to ISO date.
  const time = JSON.parse(run("pnpm", ["view", name, "time", "--json"])) as Record<
    string,
    string
  >;
  return new Map(Object.entries(time).map(([v, t]) => [v, Date.parse(t)]));
}

// The dates git gives the tags: a lightweight tag, as most action tags are, has the date
// of its commit, an annotated one that of its tagger. pnpm itself ages actions by them,
// and they need no GitHub token.
function tagTimes(action: string): Map<string, number> {
  const repo = action.split("/").slice(0, 2).join("/");
  const dir = mkdtempSync(path.join(tmpdir(), "fresh-tags-"));
  try {
    const git = (...args: string[]): string => run("git", ["-C", dir, ...args]);
    git("init", "--quiet", "--bare");
    git(
      "fetch",
      "--quiet",
      "--depth=1",
      "--filter=tree:0",
      "--no-tags",
      `https://github.com/${repo}`,
      "refs/tags/*:refs/tags/*",
    );
    const lines = git(
      "for-each-ref",
      "--format=%(creatordate:unix) %(refname:strip=2)",
      "refs/tags",
    );
    return new Map(
      lines
        .trim()
        .split("\n")
        .map((line) => {
          const [seconds = "", tag = ""] = line.split(" ", 2);
          return [tag.replace(/^v/u, ""), Number(seconds) * 1000];
        }),
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

if (import.meta.main) {
  const windowMs = Number(run("pnpm", ["config", "get", "minimumReleaseAge"])) * 60_000;
  // pnpm outdated exits 1 when it finds an update, so its status alone isn't a failure.
  const outdated = spawnSync(
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- A developer tool: pnpm comes from the same PATH as the pnpm that runs it.
    "pnpm",
    ["-r", "outdated", "--include-github-actions", "--format", "json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- The report pnpm outdated prints; a failed run prints none and the parse throws.
  const rows = JSON.parse(outdated.stdout) as Record<
    string,
    { current: string; latest: string; dependencyType: string }
  >;
  let remaining = 0;
  for (const [key, { current, latest, dependencyType }] of Object.entries(rows)) {
    const update = `${key} ${current} -> ${latest}`;
    if (replacedQuickly(latest, releaseTimes(rowName(key), dependencyType), windowMs)) {
      process.stdout.write(`${update}: skipped, a newer release replaced it quickly\n`);
    } else {
      process.stdout.write(`${update}\n`);
      remaining += 1;
    }
  }
  process.exitCode = remaining > 0 ? 1 : 0;
}
