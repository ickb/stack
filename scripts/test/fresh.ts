import assert from "node:assert/strict";
import test from "node:test";
import { replacedQuickly, rowName } from "../tooling/fresh.ts";

const day = 86_400_000;
const window = 3 * day;

function quick(target: string, releases: Record<string, number>): boolean {
  return replacedQuickly(
    target,
    new Map(Object.entries(releases).map(([v, d]) => [v, d * day])),
    window,
  );
}

void test("a newer stable release on the same line within the window replaces the target", () => {
  assert.equal(quick("1.2.0", { "1.2.0": 0, "1.2.1": 2 }), true);
  assert.equal(quick("1.2.0", { "1.2.0": 0, "1.3.0": 2 }), true);
  assert.equal(quick("0.5.1", { "0.5.1": 0, "0.5.2": 2 }), true);
  assert.equal(quick("2.0.0-rc.1", { "2.0.0-rc.1": 0, "2.0.0": 2 }), true);
});

void test("other releases leave the target standing", () => {
  assert.equal(
    quick("1.2.0", {
      created: 0,
      "1.1.9": 1, // older line, a backport
      "1.2.0": 0,
      "1.2.1": 3, // after the window
      "1.2.2": -1, // before the target
      "1.3.0-beta.0": 1, // prerelease
      "2.0.0": 1, // next major
    }),
    false,
  );
  assert.equal(quick("0.5.1", { "0.5.1": 0, "0.6.0": 1 }), false);
});

void test("a missing or unparsable publish time is a defect", () => {
  assert.throws(() => quick("1.2.0", { "1.2.1": 0 }), /No publish time for 1\.2\.0/u);
  assert.throws(() => quick("1.2.0", { "1.2.0": 0, "1.2.1": NaN }), /Unparsable/u);
});

void test("a row key names its package or action without the version pnpm adds", () => {
  assert.equal(rowName("actions/checkout@5.0.1 (github action)"), "actions/checkout");
  assert.equal(rowName("@scope/pkg@1.0.0 (dev)"), "@scope/pkg");
  assert.equal(rowName("@scope/pkg"), "@scope/pkg");
});
