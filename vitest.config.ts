import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Vitest configuration for ClinicFlow unit and integration tests.
 *
 * Runs in Node by default so server domain services, validation schemas,
 * and database helpers execute fast with the same `@/*` path alias as Next.js.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    exclude: ["node_modules", ".next", "e2e", "src/**/*.integration.test.ts"],
    clearMocks: true,
    restoreMocks: true,
  },
});
