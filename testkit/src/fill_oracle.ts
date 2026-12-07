// Brute force over the contract oracle: every output a payment may leave, judged by
// validateMatch alone, so a matcher's completeness is checked against the contract's own
// rules and not against a formula that shares its rounding.
import { validateMatch, type OracleInfo, type OrderState } from "./contract_oracle.ts";

/**
 * What the contract lets one payment take from an order in one direction. `a` is what the
 * order gives (CKB from a buyer, UDT from a seller) and `b` what the caller pays.
 */
export interface OracleFill {
  /** The `b` paid into the order. */
  payment: bigint;
  /** The most `a` any valid output leaves the caller, 0 when none is valid. */
  take: bigint;
  /** Whether that most completes the order: its `a` side is empty. */
  completes: boolean;
  /** Whether some valid output leaves `a` in the order: a partial at this payment. */
  partial: boolean;
}

/**
 * Every payment from 1 up to the first that completes the order, or `maxPayment`, each
 * with every take from 1 to all of `a` tried against the contract.
 */
export function oracleFills(
  input: OrderState,
  info: OracleInfo,
  isCkb2Udt: boolean,
  maxPayment: bigint,
): OracleFill[] {
  const all = isCkb2Udt ? input.ckbUnoccupied : input.udt;
  const fills: OracleFill[] = [];
  for (let payment = 1n; payment <= maxPayment; payment += 1n) {
    let take = 0n;
    let partial = false;
    for (let tried = 1n; tried <= all; tried += 1n) {
      const output = isCkb2Udt
        ? {
            ckb: input.ckb - tried,
            udt: input.udt + payment,
            ckbUnoccupied: input.ckbUnoccupied - tried,
          }
        : {
            ckb: input.ckb + payment,
            udt: input.udt - tried,
            // Stryker disable next-line ArithmeticOperator: the contract reads no unoccupied CKB of a UDT-to-CKB match.
            ckbUnoccupied: input.ckbUnoccupied + payment,
          };
      if (validateMatch(input, output, info) === "ok") {
        take = tried;
        partial ||= tried < all;
      }
    }
    const completes = take > 0n && take === all;
    fills.push({ payment, take, completes, partial });
    if (completes) {
      break;
    }
  }
  return fills;
}
