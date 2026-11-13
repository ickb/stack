import { describe, expect, it } from "vitest";
import * as entry from "../src/index.ts";

const sdk = entry.ickb;

describe("sdk package barrel", () => {
  it("exports the ickb namespace alone", () => {
    expect(Object.keys(entry)).toEqual(["ickb"]);
  });

  it("exports the iCKB token script frozen, since every app shares the SDK's instance", () => {
    expect(Object.isFrozen(sdk.UDT)).toBe(true);
  });

  it("exports the conversion workflow and nothing of the layers beneath it", () => {
    for (const name of [
      "buildConversionTransaction",
      "commitTransaction",
      "readHistory",
      "exchangeRatioAt",
      "quoteConversion",
      "readState",
      "UDT",
    ]) {
      expect(sdk).toHaveProperty(name);
    }
    for (const name of [
      "findOrders",
      "completeFirstFundable",
      "quoteOrder",
      "estimateConversionOrder",
      "buildBaseTransaction",
      "readyAt",
      "Ratio",
      "mintOrderOf",
      "projectState",
      "readRawState",
      "signerAccountLocks",
      "WALLET_LOCK_UP",
      "internalsOf",
      "withInternal",
    ]) {
      expect(sdk).not.toHaveProperty(name);
    }
  });
});
