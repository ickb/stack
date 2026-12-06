import { ccc } from "@ckb-ccc/ccc";
import { script } from "@ickb/testkit";
import { replaceEqualDeep } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { projectState } from "../../../sdk/src/conversion/projection.ts";
import {
  broadcastBeforeOf,
  internalsOf,
  withInternal,
} from "../../../sdk/src/internal.ts";
import { state } from "../../../sdk/test/transaction/base/support/sdk_core_support.ts";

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
});
