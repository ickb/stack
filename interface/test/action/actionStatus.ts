import { ccc } from "@ckb-ccc/ccc";
import { describe, expect, it } from "vitest";
import {
  actionLabel,
  actionMessage,
  conversionIntentText,
  readyLabel,
  unavailableConversionMessage,
  type ActionFlags,
  type Converting,
} from "../../src/action/actionStatus.ts";
import { noCollectionMessage, noRequestMessage } from "../../src/action/transaction.ts";
import { activeTxInfo } from "./fixtures/transaction.ts";

const walletRejected = "wallet rejected";
const requestConversion = "request conversion";

describe("action status", () => {
  it("shows the last attempt's failure as recorded", () => {
    expect(actionMessage(activeTxInfo(), { ...flags(), failure: walletRejected })).toBe(
      "⚠\u{FE0E} wallet rejected",
    );
    expect(actionMessage(activeTxInfo(), { ...flags(), failure: noRequestMessage })).toBe(
      `⚠\u{FE0E} ${noRequestMessage}`,
    );
  });

  it("shows the last commit's confirmation as it is, after any failure", () => {
    const confirmation = "Transaction confirmed. Hash: 0xab";
    expect(actionMessage(activeTxInfo(), { ...flags(), amount: 0n, confirmation })).toBe(
      confirmation,
    );
    expect(
      actionMessage(activeTxInfo(), {
        ...flags(),
        confirmation,
        failure: walletRejected,
      }),
    ).toBe("⚠\u{FE0E} wallet rejected");
  });

  it("shows frozen, pending, and preview messages", () => {
    const txInfo = activeTxInfo();
    expect(actionMessage(txInfo, { ...flags(), isFrozen: true, message: "Frozen" })).toBe(
      "Frozen",
    );
    expect(actionMessage(txInfo, { ...flags(), isStateFetching: true })).toBe(
      "Refreshing iCKB data...",
    );
    expect(actionMessage(txInfo, { ...flags(), isTxPreviewFetching: true })).toBe(
      "Preparing preview...",
    );
    expect(actionMessage(failedTxInfo("bad preview"), flags())).toBe(
      "⚠\u{FE0E} bad preview",
    );
    // The preview lags the typed amount, so an availability error is worded for the screen.
    expect(actionMessage(failedTxInfo(noCollectionMessage), flags())).toBe(
      noRequestMessage,
    );
    expect(actionMessage(undefined, flags())).toBe(noRequestMessage);
    expect(
      actionMessage(failedTxInfo(noRequestMessage), {
        ...flags(),
        amount: 0n,
        unavailableMessage: noCollectionMessage,
      }),
    ).toBe(noCollectionMessage);
    expect(
      actionMessage(
        {
          ...txInfo,
          conversionKind: "order",
          cellSpace: ccc.fixedPointFrom(1295),
        },
        { ...flags(), hasCollectable: true },
      ),
    ).toBe(
      "Converts when a bot fills it, estimated below. Includes 1,295 CKB of cell space, returned when collected. Also collects converted funds.",
    );
    // Nothing to collect adds no notice, not even its separator.
    expect(actionMessage(txInfo, flags())).toBe(
      "Part converts at a fixed time, the rest when a bot fills it, estimated below. Includes 295 CKB of cell space, returned when collected.",
    );
    expect(actionMessage(txInfo, { ...flags(), hasCollectable: true })).toBe(
      "Part converts at a fixed time, the rest when a bot fills it, estimated below. Includes 295 CKB of cell space, returned when collected. Also collects converted funds.",
    );
    const collectOnly = { ...txInfo, conversionKind: "collect-only" as const };
    expect(
      actionMessage(collectOnly, { ...flags(), amount: 0n, hasCollectable: true }),
    ).toBe("Collects everything that was converting.");
    // The button reads the same either way, so the line names what stays.
    expect(
      actionMessage(collectOnly, {
        ...flags(),
        amount: 0n,
        hasCollectable: true,
        hasConverting: true,
      }),
    ).toBe("Collects what is ready, the rest keeps converting.");
    expect(
      actionMessage(
        { ...txInfo, conversionKind: "direct-plus-order" },
        { ...flags(), hasCollectable: true },
      ),
    ).toBe(
      "Part converts at a fixed time, the rest when a bot fills it, estimated below. Includes 295 CKB of cell space, returned when collected. Also collects converted funds.",
    );
    expect(
      actionMessage(txInfo, { ...flags(), amount: undefined, amountError: "Bad amount" }),
    ).toBe("⚠\u{FE0E} Bad amount");
    expect(
      actionMessage(txInfo, { ...flags(), amount: undefined, amountError: "" }),
    ).toBe("Finish entering the amount.");
  });

  it.each([
    ["order", "Converts when a bot fills it, estimated below."],
    [
      "direct-plus-order",
      "Part converts at a fixed time, the rest when a bot fills it, estimated below.",
    ],
  ] as const)("describes %s intent exactly", (kind, expected) => {
    expect(conversionIntentText(kind)).toBe(expected);
  });

  it("labels action availability", () => {
    expect(actionLabel(0n, true)).toBe("collect converted funds");
    expect(actionLabel(0n, false)).toBe("request conversion");
    expect(actionLabel(1n, true)).toBe(requestConversion);
    expect(unavailableConversionMessage(1n)).toBe(noRequestMessage);
    expect(unavailableConversionMessage(0n)).toBe(noCollectionMessage);
  });
});

describe("readyLabel", () => {
  const at = (ms: number, isLate?: boolean): Converting => ({
    readyAt: new Date(ms),
    isLate,
  });

  it("counts down to the latest date in minute, hour, and day windows", () => {
    const minute = 60_000;
    const hour = 60 * minute;
    const day = 24 * hour;
    const inFrom10 = (ms: number): string => readyLabel([at(10 + ms)], 10);

    expect(inFrom10(1)).toBe("in 1 minute");
    expect(inFrom10(minute)).toBe("in 1 minute");
    expect(inFrom10(minute + 1)).toBe("in 2 minutes");
    expect(inFrom10(90 * minute)).toBe("in 90 minutes");
    expect(inFrom10(90 * minute + 1)).toBe("in 2 hours");
    expect(inFrom10(2 * hour)).toBe("in 2 hours");
    expect(inFrom10(day)).toBe("in 24 hours");
    expect(inFrom10(day + 1)).toBe("in 2 days");
    // The latest date counts, even beside a late order.
    expect(readyLabel([at(10 + minute), at(0, true), at(10 + 3 * minute)], 10)).toBe(
      "in 3 minutes",
    );
  });

  it("names what is due without a date", () => {
    expect(readyLabel([], 10)).toBe("collectable");
    expect(readyLabel([at(10), at(9, false)], 10)).toBe("any moment");
    expect(readyLabel([at(10), at(9, true)], 10)).toBe("taking longer than usual");
  });
});

function flags(): ActionFlags {
  return {
    amount: 100000000n,
    amountError: "",
    failure: "",
    confirmation: "",
    hasCollectable: false,
    hasConverting: false,
    isFrozen: false,
    isStateFetching: false,
    isTxPreviewFetching: false,
    message: "",
    unavailableMessage: noRequestMessage,
  };
}

function failedTxInfo(error: string): Parameters<typeof actionMessage>[0] {
  return { ok: false, error };
}
