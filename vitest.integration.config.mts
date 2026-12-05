import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": resolve(rootDir, "src") } },
  test: {
    environment: "node",
    clearMocks: false,
    // Runs after the production build and Drizzle migrations against the
    // CI PostgreSQL instance (DATABASE_URL is provided by the workflow).
    env: { RUN_DB_BACKED_ACCEPTANCE: "1" },
    include: ["tests/**/*.integration.test.ts"],
    pool: "forks",
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
