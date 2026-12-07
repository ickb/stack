import { ccc } from "@ckb-ccc/ccc";
import { script } from "@ickb/testkit";
import { replaceEqualDeep } from "@tanstack/react-query";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { projectState } from "../../../sdk/src/conversion/projection.ts";
import {
  broadcastBeforeOf,
  internalsOf,
  withInternal,
} from "../../../sdk/src/internal.ts";
import { state } from "../../../sdk/test/transaction/base/support/sdk_core_support.ts";

// The app loads no node types; declare the one node global the seed hook needs.
declare const process: { env: Record<string, string | undefined> };

// fast-check prints the failing seed; VITEST_FC_SEED=<seed> replays that exact run.
const seedText = process.env["VITEST_FC_SEED"];
const runs = seedText === undefined ? {} : { seed: Number(seedText) };

// A refetch whose data changed: TanStack Query shares the previous data's equal parts.
describe("what the SDK returns, held in a query", () => {
  it("keeps a state's internals through a refetch's structural sharing", () => {
    const read = (apyPercent: number): ReturnType<typeof projectState> =>
      projectState(
        internalsOf(state({ apyPercent })),
        { capacityCells: [], nativeUdtCells: [], receipts: [], withdrawalGroups: [] },
        [],
        script("11"),
      );
    const next = read(2);

    expect(internalsOf(replaceEqualDeep(read(1), next))).toBe(internalsOf(next));
    // The name a console or a debugger shows for it.
    expect(Object.prototype.toString.call(next)).toBe("[object @ickb/sdk]");
  });

  it("keeps a build result's send deadline through a refetch's structural sharing", () => {
    // The shape buildConversionTransaction returns for a plan that requests withdrawals.
    const build = (networkFee: bigint): object =>
      withInternal(
        { ok: true as const, networkFee },
        {
          broadcastBefore: {
            epoch: ccc.Epoch.from([5n, 0n, 1n]),
            tipMaxAgeMs: 1_800_000,
          },
        },
      );
    const next = build(2n);

    expect(broadcastBeforeOf(replaceEqualDeep(build(1n), next))).toBe(
      broadcastBeforeOf(next),
    );
  });

  it("keeps any build result's send deadline through a spread or a refetch", () => {
    // The previous data often has the same public fields, which structural sharing would
    // keep in place of the new result were it a plain object, deadline and all.
    const resultArb = fc.record({
      networkFee: fc.bigInt({ min: 0n, max: 3n }),
      action: fc.constantFrom(undefined, "deposit", "withdraw"),
      epoch: fc.option(fc.bigInt({ min: 0n, max: 3n }), { nil: undefined }),
    });
    const build = ({
      networkFee,
      action,
      epoch,
    }: typeof resultArb extends fc.Arbitrary<infer T> ? T : never): object =>
      withInternal(
        { ok: true as const, networkFee, ...(action === undefined ? {} : { action }) },
        {
          broadcastBefore:
            epoch === undefined
              ? undefined
              : { epoch: ccc.Epoch.from([epoch, 0n, 1n]), tipMaxAgeMs: 1_800_000 },
        },
      );
    fc.assert(
      fc.property(resultArb, resultArb, fc.boolean(), (previous, current, same) => {
        const next = build(current);
        const deadline = broadcastBeforeOf(next);
        const held = build(same ? { ...current, epoch: previous.epoch } : previous);

        expect(broadcastBeforeOf({ ...next })).toBe(deadline);
        expect(broadcastBeforeOf(replaceEqualDeep(held, next))).toBe(deadline);
      }),
      runs,
    );
  });
});
