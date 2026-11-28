import { afterAll } from "vitest";
import { readConfig, verifyDestination } from "./isolation.js";

// setupFiles completes before test imports. No development .env fallback.
const connectionString = readConfig(process.env);
await verifyDestination(connectionString);
// pg/PrismaPg applies this startup option to every pooled connection in these suites.
// No persistent ALTER ROLE/DATABASE and no changes to the normal API process.
process.env.PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=5000";
process.env.DATABASE_URL = connectionString;
process.env.DOTENV_CONFIG_PATH = "__official_no_dotenv_file__";
process.env.MAIL_MODE = "log";
// Inert values satisfy the existing env schema; no Garage credentials are inherited.
process.env.S3_ENDPOINT = "http://127.0.0.1:1";
process.env.S3_ACCESS_KEY = "official-tests-disabled";
process.env.S3_SECRET_KEY = "official-tests-disabled";
process.env.S3_BUCKET = "official-tests-disabled";

afterAll(async () => {
  const { prisma } = await import("../../src/lib/prisma.js");
  await prisma.$disconnect();
});

