import { preflight } from "./authorization.js";
// No production imports, Prisma initialization or Express before identity + permissions.
const { url } = await preflight(process.env);
process.env.DATABASE_URL = url; // Exclusively the validated official URL, never a fallback.
process.env.PGOPTIONS = "-c default_transaction_read_only=off -c statement_timeout=10000";
process.env.DOTENV_CONFIG_PATH = "__official_b3_no_dotenv__";
process.env.OFFICIAL_ASSESSMENTS_ENABLED = "true";
process.env.WEB_ORIGIN = "http://localhost:3000";
process.env.MAIL_MODE = "log";
process.env.S3_ENDPOINT = "http://127.0.0.1:1";
process.env.S3_ACCESS_KEY = "official-tests-disabled";
process.env.S3_SECRET_KEY = "official-tests-disabled";
process.env.S3_BUCKET = "official-tests-disabled";

