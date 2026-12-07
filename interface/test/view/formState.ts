import { describe, expect, it } from "vitest";
import { figureText, groupDigits } from "../../src/shared/figures.ts";
import { CKB, parseAmountInput } from "../../src/shared/utils.ts";
import { amountQuoteText, caretAfter, formAssets } from "../../src/view/formState.ts";
import { state } from "../action/fixtures/transaction.ts";

const unit = { ckbScale: 1n, udtScale: 1n };

describe("amountQuoteText", () => {
  it("shows zero output for empty or zero input without waiting for a quote", () => {
    expect(amountQuoteText(true, parseAmountInput(""), undefined)).toBe("0");
    expect(amountQuoteText(true, parseAmountInput("0"), undefined)).toBe("0");
  });

  it("distinguishes an editing intermediate from invalid input", () => {
    expect(amountQuoteText(true, parseAmountInput("."), undefined)).toBe("...");
    expect(amountQuoteText(true, parseAmountInput("1e2"), undefined)).toBe(
      "Enter a decimal amount with up to 8 decimal places",
    );
  });

  it("uses live quote state for non-zero input", () => {
    expect(amountQuoteText(true, parseAmountInput("2"), unit)).toBe("2.00");
    expect(amountQuoteText(false, parseAmountInput("2"), unit)).toBe("2.00");
  });
});

describe("groupDigits", () => {
  it("groups a typed or quoted decimal and leaves anything else alone", () => {
    expect(groupDigits("")).toBe("");
    expect(groupDigits("999")).toBe("999");
    expect(groupDigits("1234567.12345678")).toBe("1,234,567.12345678");
    expect(groupDigits("1234.")).toBe("1,234.");
    expect(groupDigits(".5")).toBe(".5");
    expect(groupDigits("1e2")).toBe("1e2");
    // Grouping an invalid entry would hide what was typed.
    expect(groupDigits("1234e5")).toBe("1234e5");
    expect(groupDigits("1234.5e")).toBe("1234.5e");
    expect(groupDigits("1234.5.6")).toBe("1234.5.6");
  });

  it("puts the caret back after the same non-comma characters", () => {
    expect(caretAfter("1,234", 1)).toBe(1);
    expect(caretAfter("1,234", 2)).toBe(3);
    expect(caretAfter("1,234,567.5", 7)).toBe(9);
    expect(caretAfter("1,234", 4)).toBe(5);
  });
});

describe("formAssets", () => {
  it("sets each Max to what one transaction can convert, below the available amount", () => {
    // An account past one transaction's share of cells: its Maxes count only that share.
    const [ickbAsset, ckb] = formAssets(
      state({
        ckbNative: 9n,
        ickbNative: 9n,
        ckbConvertible: 4n,
        ickbConvertible: 5n,
      }),
      false,
    );

    expect(ickbAsset.max).toBe(5n);
    expect(ckb.max).toBe(4n);
  });

  it("returns bare asset labels until balances load", () => {
    expect(formAssets(undefined, true)).toEqual([{ name: "CKB" }, { name: "iCKB" }]);
  });
});

describe("balance figures", () => {
  it("groups thousands and truncates to two decimals", () => {
    expect(figureText(0n)).toBe("0.00");
    expect(figureText(400333n * CKB + 11456155n)).toBe("400,333.11");
    expect(figureText(CKB - 1n)).toBe("0.99");
    expect(figureText(100000000000n * CKB)).toBe("100,000,000,000.00");
  });

  it("compacts from the given whole units, still with two decimals", () => {
    expect(figureText(999999n * CKB + 99999999n, 1_000_000n)).toBe("999,999.99");
    expect(figureText(1_000_000n * CKB, 1_000_000n)).toBe("1.00M");
    expect(figureText(12345678n * CKB, 1_000_000n)).toBe("12.34M");
    expect(figureText(1999999999n * CKB, 1_000_000n)).toBe("1.99B");
  });
});
