import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/official-draft/**/*.draft-http.ts"],
    setupFiles: ["./tests/official-draft/setup.ts"],
    env: { NODE_ENV: "test" },
    fileParallelism: false, maxWorkers: 1, retry: 0,
    testTimeout: 120000, hookTimeout: 60000, bail: 1,
  },
});

