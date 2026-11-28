import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/official-auth/**/*.auth-http.ts"],
    setupFiles: ["./tests/official-auth/setup.ts"],
    env: { NODE_ENV: "test" },
    fileParallelism: false, maxWorkers: 1,
    testTimeout: 30000, hookTimeout: 60000, bail: 1,
  },
});

