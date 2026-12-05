import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // DB-backed suites run only in the Gateway job (vitest.integration.config.mts).
    exclude: ["**/node_modules/**", "**/*.integration.test.ts"],
    clearMocks: true,
  },
});
