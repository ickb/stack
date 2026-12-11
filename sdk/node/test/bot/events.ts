import { describe, expect, it } from "vitest";
import { createProcessId } from "../../src/bot/events.ts";

describe("bot events", () => {
  it("creates process ids with timestamp and process evidence", () => {
    expect(createProcessId()).toMatch(/^\d{4}-\d\d-\d\dT.*Z-[\da-z]+$/u);
  });
});
