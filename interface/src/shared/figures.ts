import { ccc } from "@ckb-ccc/ccc";
import { CKB } from "./utils.ts";

const twoDecimalFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Two decimals, rounded half up: the estimate's precision on screen. */
export function twoDecimals(shannons: bigint): string {
  return twoDecimalFormat.format(exactDecimal(shannons));
}

/**
 * CCC's exact decimal string, typed for Intl, which formats a numeric string as written
 * rather than through a double that cannot hold eight decimals of a large amount.
 */
function exactDecimal(shannons: bigint): `${number}` {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- fixedPointToString returns a plain decimal numeral.
  return ccc.fixedPointToString(shannons) as `${number}`;
}

// A balance rounds toward zero, so a figure the user types back never exceeds what is held.
const balanceFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: "trunc",
});

const compactBalanceFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: "trunc",
});

/** A balance figure: two decimals, thousands grouped, compact ("123.45K") from `compactFrom` whole units. */
export function figureText(shannons: bigint, compactFrom?: bigint): string {
  const decimal = exactDecimal(shannons);
  // Asked as "below the threshold" because a bigint compared with undefined is false: with
  // the order reversed, the undefined test would change nothing a test can see.
  return compactFrom === undefined || shannons / CKB < compactFrom
    ? balanceFormat.format(decimal)
    : compactBalanceFormat.format(decimal);
}

/**
 * Thousands separators for a plain decimal string, as typed or as quoted; anything else,
 * an intermediate like "." or an invalid entry like "1e2", comes back untouched.
 */
export function groupDigits(text: string): string {
  // eslint-disable-next-line security/detect-unsafe-regex -- The optional group starts with a literal dot, so no input backtracks.
  if (!/^\d*(?:\.\d*)?$/u.test(text)) {
    return text;
  }
  // The whole part ends at the dot, or at the end without one.
  const end = text.search(/\.|$/u);
  const whole = text.slice(0, end);
  let grouped = "";
  for (let index = 0; index < whole.length; index += 1) {
    if (index > 0 && (whole.length - index) % 3 === 0) {
      grouped += ",";
    }
    grouped += whole.charAt(index);
  }
  return `${grouped}${text.slice(end)}`;
}

/** The chart caption's amount, in the ticks' own compact style so the two never disagree. */
export function chartAmountText(shannons: bigint): string {
  return compactText(shannons, 1);
}

// Three significant digits with a K, M or B suffix and no trailing zeros; below 1 the
// two-decimal cap wins, so 0.8283 reads 0.83 rather than 0.828.
const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
  maximumFractionDigits: 2,
  roundingPriority: "lessPrecision",
});

/** The amount scaled by `scale`, in the chart's compact style. */
export function compactText(shannons: bigint, scale: number): string {
  return compactFormat.format(Number(ccc.fixedPointToString(shannons)) * scale);
}

/**
 * The axis labels' format: `compactText` padded to the most decimals any of `scales` shows.
 * Right-aligned "1", "1.1" and "1.21" put their digits in different places; "1.00", "1.10"
 * and "1.21" line up.
 */
export function tickFormat(
  shannons: bigint,
  scales: readonly number[],
): (scale: number) => string {
  const amount = Number(ccc.fixedPointToString(shannons));
  const places = Math.max(
    ...scales.map(
      (scale) =>
        compactFormat
          .formatToParts(amount * scale)
          .find(({ type }) => type === "fraction")?.value.length ?? 0,
    ),
  );
  const format = new Intl.NumberFormat("en-US", {
    notation: "compact",
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
  return (scale) => format.format(amount * scale);
}
