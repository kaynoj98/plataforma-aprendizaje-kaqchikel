import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/official-create/**/*.create-http.ts"],
    setupFiles: ["./tests/official-create/setup.ts"],
    env: { NODE_ENV: "test" },
    fileParallelism: false, maxWorkers: 1, retry: 0,
    testTimeout: 120000, hookTimeout: 60000, bail: 1,
  },
});
