import { preflight } from "./authorization.js";

// Comprobación previa sin importar Prisma,
// Express ni las fixtures de integración.

try {
  await preflight(process.env);

  console.log("D1_PREFLIGHT_OK");
} catch {
  console.error("OFFICIAL_D1_PREFLIGHT_FAILED_NO_WRITES");

  process.exitCode = 1;
}
