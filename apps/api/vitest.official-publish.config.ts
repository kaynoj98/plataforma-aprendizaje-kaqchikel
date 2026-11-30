import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/official-publish/publish.http.ts"],

    setupFiles: ["./tests/official-publish/setup.ts"],

    env: {
      NODE_ENV: "test",
    },

    fileParallelism: false,
    maxWorkers: 1,

    retry: 0,
    bail: 1,

    testTimeout: 120000,
    hookTimeout: 60000,
  },
});
