import { describe, expect, it, vi } from "vitest";
import { internalsOf } from "../../../src/internal.ts";
import { readState } from "../../../src/state.ts";
import { CKB_RESERVE } from "../../src/shared/reserve.ts";
import { readStimulusState } from "../../src/stimulus/state.ts";
import {
  accountState,
  CKB,
  order,
  plainCell,
  runtime,
  systemState,
} from "./support/fixtures.ts";

// The fixture runtime serves its state as the signer's read.
vi.mock(import("../../../src/state.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  readState: vi.fn(),
}));

describe("readStimulusState", () => {
  it("collects fulfilled and refused orders and keeps fillable ones live, whatever their age", async () => {
    const system = systemState();
    const tipNumber = system.tip.number;
    const fulfilled = await order("a1", false, undefined, tipNumber);
    // Fillable, so kept however long it has sat: there is no age cutoff.
    const old = await order("a3", true, undefined, 1n);
    const uncommitted = await order("a4", true);
    // A buy at par: the bot's matcher gains nothing on it and the ratio only grows past it.
    const refused = await order("a5", true, system.exchangeRatio, tipNumber);

    const target = runtime({
      system,
      account: accountState({ capacityCells: [plainCell(1500n * CKB, "b1")] }),
      orders: [fulfilled, old, uncommitted, refused],
    });

    const state = await readStimulusState(target);

    expect(readState).toHaveBeenCalledWith(target.signer);

    expect(state.orders).toEqual({ live: 3, fulfilled: 1, refused: 1 });
    expect(state.ckbNative).toBe(1500n * CKB);
    // Plain CKB plus the two collectable groups' cells; live groups count only toward the
    // total. One turn draws from what one transaction converts, less the reserve.
    expect(state.ckbNative + state.ckbCollectable).toBe(
      1500n * CKB + fulfilled.ckbValue + refused.ckbValue,
    );
    expect(state.budgets.ckb).toBe(state.ckbConvertible - CKB_RESERVE);
    expect(state.budgets.ickb).toBe(state.ickbConvertible);
    // The largest first: the refused order still holds its 100 CKB.
    expect(internalsOf(state).availableOrders).toEqual([refused, fulfilled]);
  });

  it("clamps the CKB budget at zero", async () => {
    const state = await readStimulusState(
      runtime({
        account: accountState({ capacityCells: [plainCell(100n * CKB, "b1")] }),
      }),
    );

    expect(state.budgets).toMatchObject({ ckb: 0n, ickb: 0n });
  });
});
