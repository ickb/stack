import type { ccc } from "@ckb-ccc/core";
import { describe, expect, it } from "vitest";
import {
  CheckedInt32LE,
  CheckedUint128LE,
  CheckedUint32LE,
  CheckedUint64LE,
  CheckedUint8,
} from "../../src/utils/codec.ts";

describe("CheckedInt32LE", () => {
  it("round-trips signed int32 bounds", () => {
    expect(CheckedInt32LE.decode(CheckedInt32LE.encode(2147483647))).toBe(2147483647);
    expect(CheckedInt32LE.decode(CheckedInt32LE.encode(-2147483648))).toBe(-2147483648);
  });

  it("rejects values outside signed int32 bounds", () => {
    expect(() => CheckedInt32LE.encode(2147483648)).toThrow(
      "NumLike out of int32 bounds",
    );
    expect(() => CheckedInt32LE.encode(-2147483649)).toThrow(
      "NumLike out of int32 bounds",
    );
  });
});

const unsignedCodecs: Array<[string, ccc.Codec<ccc.NumLike, ccc.Num>, bigint]> = [
  ["CheckedUint8", CheckedUint8, (1n << 8n) - 1n],
  ["CheckedUint32LE", CheckedUint32LE, (1n << 32n) - 1n],
  ["CheckedUint64LE", CheckedUint64LE, (1n << 64n) - 1n],
  ["CheckedUint128LE", CheckedUint128LE, (1n << 128n) - 1n],
];

describe.each(unsignedCodecs)("%s", (_name, codec, max) => {
  it("rejects negative values and overflow", () => {
    expect(() => codec.encode(-1n)).toThrow("bounds");
    expect(() => codec.encode(max + 1n)).toThrow("bounds");
  });

  it("rejects values that cannot be normalized as integers", () => {
    for (const value of [1.5, NaN]) {
      expect(() => codec.encode(value)).toThrow("NumLike number must be a safe integer");
    }
    expect(() => codec.encode("not-a-number")).toThrow(
      "NumLike must be a finite integer",
    );
  });
});
