import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["sdk", "sdk/node", "testkit", "interface"],
    coverage: {
      reporter: ["text"],
      include: ["sdk/src/**/*.ts", "sdk/node/src/**/*.ts"],
      exclude: [
        // Process entrypoints are exercised by spawning them, which V8 coverage cannot see.
        "sdk/node/src/bot.ts",
        "sdk/node/src/stimulus.ts",
      ],
      thresholds: { 100: true },
    },
  },
});
