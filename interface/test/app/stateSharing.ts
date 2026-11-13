import { script } from "@ickb/testkit";
import { replaceEqualDeep } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { projectState } from "../../../sdk/src/conversion/projection.ts";
import { internalsOf } from "../../../sdk/src/internal.ts";
import { state } from "../../../sdk/test/transaction/base/support/sdk_core_support.ts";

describe("a state the SDK read, held in a query", () => {
  it("keeps the SDK's internals through a refetch's structural sharing", () => {
    const read = (apyPercent: number): ReturnType<typeof projectState> =>
      projectState(
        internalsOf(state({ apyPercent })),
        { capacityCells: [], nativeUdtCells: [], receipts: [], withdrawalGroups: [] },
        [],
        script("11"),
      );
    // A refetch whose data changed: TanStack Query shares the previous data's equal parts.
    const next = read(2);

    expect(internalsOf(replaceEqualDeep(read(1), next))).toBe(internalsOf(next));
    // The name a console or a debugger shows for it.
    expect(Object.prototype.toString.call(next)).toBe("[object ickb.State]");
  });
});
