import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/official-http/**/*.http.ts"],
    setupFiles: ["./tests/official-support/setup.ts"],
    env: { NODE_ENV: "test" },
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 10000,
    hookTimeout: 15000,
  },
});

