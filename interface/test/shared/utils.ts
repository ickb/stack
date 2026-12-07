import { describe, expect, it } from "vitest";
import { errorMessageOf, maxShannons, parseAmountInput } from "../../src/shared/utils.ts";

describe("amount utilities", () => {
  it.each([
    ["", 0n],
    ["0", 0n],
    [".25", 25_000_000n],
    ["1.", 100_000_000n],
    ["1.23456789", 123_456_789n],
    ["184467440737.09551615", maxShannons],
  ])("parses exact fixed-point input %j", (text, amount) => {
    expect(parseAmountInput(text)).toEqual({ status: "valid", amount, error: "" });
  });

  it.each(["-1", "1e2", "1..2", "1.234567899", "abc", "１", " 1", "1\n"])(
    "rejects invalid input %j without rewriting it",
    (text) => {
      expect(parseAmountInput(text)).toMatchObject({
        status: "invalid",
        amount: undefined,
        error: "Enter a decimal amount with up to 8 decimal places",
      });
    },
  );

  it("keeps editing intermediates distinct and rejects overflow", () => {
    expect(parseAmountInput(".")).toEqual({
      status: "intermediate",
      amount: undefined,
      error: "",
    });
    expect(parseAmountInput("184467440737.09551616")).toEqual({
      status: "invalid",
      amount: undefined,
      error: "Amount exceeds the supported maximum",
    });
  });
});

describe("errorMessageOf", () => {
  it("normalizes thrown and primitive errors for UI display", () => {
    expect(errorMessageOf(new Error("boom"))).toBe("boom");
    expect(errorMessageOf("plain failure")).toBe("plain failure");
    expect(errorMessageOf(7)).toBe("7");
    expect(errorMessageOf(true)).toBe("true");
    expect(errorMessageOf(3n)).toBe("3");
    expect(errorMessageOf(undefined)).toBe("Unknown error");
  });

  it("shows the fallback for an Error without a message, not its empty JSON", () => {
    // eslint-disable-next-line unicorn/error-message -- The empty message is the case under test.
    expect(errorMessageOf(new Error(""))).toBe("Unknown error");
  });

  it("shows the innermost cause that says something, else the Error's own message", () => {
    expect(
      errorMessageOf(new Error("outer", { cause: new Error("mid", { cause: "inner" }) })),
    ).toBe("inner");
    // The SDK's wrapper around a plain-object rejection without a message.
    expect(errorMessageOf(new Error("[object Object]", { cause: { code: 4001 } }))).toBe(
      '{"code":4001}',
    );
    // eslint-disable-next-line unicorn/error-message -- An empty cause says nothing.
    expect(errorMessageOf(new Error("outer", { cause: new Error("") }))).toBe("outer");
  });

  it("uses a plain object's message and stringifies the rest", () => {
    expect(errorMessageOf({ code: 4001, message: "User rejected the request." })).toBe(
      "User rejected the request.",
    );
    expect(errorMessageOf({ reason: "bad" })).toBe('{"reason":"bad"}');
    // Only a non-empty string message stands for the object.
    expect(errorMessageOf({ message: 5 })).toBe('{"message":5}');
    expect(errorMessageOf({ message: "" })).toBe('{"message":""}');
    expect(errorMessageOf(null)).toBe("Unknown error");
  });
});
