import { defineConfig } from "vitest/config";

// Service and handler tests run without a database.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
