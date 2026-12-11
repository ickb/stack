import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.{ts,tsx}"],
    exclude: ["test/**/fixtures/**", "test/**/support/**"],
    // Before each test, as an afterEach in every file that spies did.
    restoreMocks: true,
  },
});
