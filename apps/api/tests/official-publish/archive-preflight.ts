import { authorizeRun, preflight } from "./authorization.js";

// Manual command only. No Prisma/application imports and no write probes.
try {
  if (authorizeRun(process.env).mode !== "C5") throw new Error("mode");
  await preflight(process.env);
  console.log("C5_PREFLIGHT_OK");
} catch {
  console.error("OFFICIAL_C5_PREFLIGHT_FAILED_NO_WRITES");
  process.exitCode = 1;
}
