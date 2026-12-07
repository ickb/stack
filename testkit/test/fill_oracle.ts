// Self-tests for the brute force over the contract oracle. Expected tables are derived by
// hand from the limit-order rules (limit_order/src/entry.rs:86-133), not from a matcher.
import { describe, expect, it } from "vitest";
import { oracleFills } from "../src/fill_oracle.ts";

const OCCUPIED = 100n;

describe("oracleFills", () => {
  it("gives a buyer's best take per payment up to the completion", () => {
    // Two CKB per UDT, a minimum of one CKB, three CKB left to give.
    const input = { ckb: OCCUPIED + 3n, udt: 0n, ckbUnoccupied: 3n };
    const info = { ckbToUdt: { ckbMul: 1n, udtMul: 2n }, ckbMinMatch: 1n };

    expect(oracleFills(input, info, true, 10n)).toEqual([
      { payment: 1n, take: 2n, completes: false, partial: true },
      { payment: 2n, take: 3n, completes: true, partial: true },
    ]);
    expect(oracleFills(input, info, true, 1n)).toEqual([
      { payment: 1n, take: 2n, completes: false, partial: true },
    ]);
  });

  it("lets only a completion through when the minimum exceeds what is left", () => {
    // A minimum of four CKB with three left: a buyer's partial moves too little.
    const buyer = { ckb: OCCUPIED + 3n, udt: 0n, ckbUnoccupied: 3n };
    expect(
      oracleFills(
        buyer,
        { ckbToUdt: { ckbMul: 1n, udtMul: 2n }, ckbMinMatch: 4n },
        true,
        10n,
      ),
    ).toEqual([
      { payment: 1n, take: 0n, completes: false, partial: false },
      { payment: 2n, take: 3n, completes: true, partial: false },
    ]);
    // One CKB per UDT and three UDT left: a seller's partial moves under four CKB of value.
    const seller = { ckb: OCCUPIED, udt: 3n, ckbUnoccupied: 0n };
    expect(
      oracleFills(
        seller,
        { udtToCkb: { ckbMul: 1n, udtMul: 1n }, ckbMinMatch: 4n },
        false,
        10n,
      ),
    ).toEqual([
      { payment: 1n, take: 0n, completes: false, partial: false },
      { payment: 2n, take: 0n, completes: false, partial: false },
      { payment: 3n, take: 3n, completes: true, partial: false },
    ]);
  });

  it("finds a seller's partials and nothing to take from an empty side", () => {
    // Two CKB per UDT, a minimum of one CKB: a partial needs a whole UDT, two CKB.
    const seller = { ckb: OCCUPIED, udt: 2n, ckbUnoccupied: 0n };
    expect(
      oracleFills(
        seller,
        { udtToCkb: { ckbMul: 1n, udtMul: 2n }, ckbMinMatch: 1n },
        false,
        10n,
      ),
    ).toEqual([
      { payment: 1n, take: 0n, completes: false, partial: false },
      { payment: 2n, take: 1n, completes: false, partial: true },
      { payment: 3n, take: 1n, completes: false, partial: true },
      { payment: 4n, take: 2n, completes: true, partial: true },
    ]);
    // A buyer with no CKB left gives nothing at any payment, and nothing completes.
    const fulfilled = { ckb: OCCUPIED, udt: 5n, ckbUnoccupied: 0n };
    expect(
      oracleFills(
        fulfilled,
        { ckbToUdt: { ckbMul: 1n, udtMul: 1n }, ckbMinMatch: 1n },
        true,
        2n,
      ),
    ).toEqual([
      { payment: 1n, take: 0n, completes: false, partial: false },
      { payment: 2n, take: 0n, completes: false, partial: false },
    ]);
  });
});
