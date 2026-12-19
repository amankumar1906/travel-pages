import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Every file talks to the same test database, so run them one at a time.
    fileParallelism: false,
  },
});
