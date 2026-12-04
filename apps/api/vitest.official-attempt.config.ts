import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/official-attempt/attempt.http.ts"],

    setupFiles: ["./tests/official-attempt/setup.ts"],

    env: {
      NODE_ENV: "test",
    },

    fileParallelism: false,

    maxWorkers: 1,

    retry: 0,

    testTimeout: 180000,

    hookTimeout: 60000,

    bail: 1,
  },
});
