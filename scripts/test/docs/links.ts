// Every relative link in the tracked Markdown, and every link into master here, names a
// file that exists and, into a Markdown file, a heading it has: a broken README link once
// got past the gate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// The SDK README links into this repository's master by URL, since npm ships none of the
// files it links to; such a link is checked as the file it names here.
const masterUrl = /^https:\/\/github\.com\/ickb\/stack\/(?:blob|tree)\/master\//;

/** The lines outside code blocks, which hold examples rather than prose. */
function prose(file: string): string[] {
  let inFence = false;
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => {
      if (line.startsWith("```")) {
        inFence = !inFence;
        return false;
      }
      return !inFence;
    });
}

/** GitHub's heading anchors: lowercase, punctuation dropped, each space a hyphen. */
const anchors = (file: string): Set<string> =>
  new Set(
    prose(file)
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) =>
        line
          .replace(/^#+/, "")
          .trim()
          .toLowerCase()
          .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
          .replaceAll(/\s/g, "-"),
      ),
  );

/** Why the relative link `target` in `source` is broken, or undefined when it is not. */
function brokenReason(source: string, target: string): string | undefined {
  const [linked = "", fragment] = target.split("#", 2);
  const resolved = linked === "" ? source : path.resolve(path.dirname(source), linked);
  if (!existsSync(resolved)) {
    return "no such file";
  }
  if (
    fragment !== undefined &&
    resolved.endsWith(".md") &&
    !anchors(resolved).has(decodeURIComponent(fragment))
  ) {
    return "no such heading";
  }
  return undefined;
}

// eslint-disable-next-line sonarjs/no-os-command-from-path -- A developer tool: git comes from the same PATH as the pnpm that runs this test.
const tracked = execFileSync("git", ["ls-files", "-z", "*.md"], {
  cwd: rootDir,
  encoding: "utf8",
})
  .split("\0")
  .filter((file) => file !== "");

void test("every relative or master Markdown link reaches its file and heading", () => {
  const broken = tracked.flatMap((file) => {
    const source = path.join(rootDir, file);
    return (
      prose(source)
        // A code span holds an example, not a link.
        .flatMap((line) => [
          ...line.replaceAll(/`[^`]*`/g, "").matchAll(/\]\(([^)\s]+)\)/g),
        ])
        .map(([, target = ""]) => target)
        .filter((target) => !/^[a-z][\d+.a-z-]*:/i.test(target.replace(masterUrl, "")))
        .flatMap((target) => {
          const reason = brokenReason(source, target.replace(masterUrl, `${rootDir}/`));
          return reason === undefined ? [] : [`${file}: ${target} (${reason})`];
        })
    );
  });
  assert.deepEqual(broken, []);
});
