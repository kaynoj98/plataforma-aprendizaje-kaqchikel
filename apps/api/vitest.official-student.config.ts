import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/official-student/**/*.student-http.ts"],

    setupFiles: ["./tests/official-student/setup.ts"],

    env: {
      NODE_ENV: "test",
    },

    fileParallelism: false,

    maxWorkers: 1,

    retry: 0,

    testTimeout: 120000,

    hookTimeout: 60000,

    bail: 1,
  },
});
