import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Vitest configuration for PostgreSQL database integration tests.
 *
 * Kept separate from `pnpm test` so fast unit tests run without a live database,
 * while `pnpm test:integration` exercises real PostgreSQL constraints, composite
 * foreign keys, tenant isolation, and seed idempotency.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    exclude: ["node_modules", ".next", "e2e"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    fileParallelism: false,
    clearMocks: true,
    restoreMocks: true,
  },
});
