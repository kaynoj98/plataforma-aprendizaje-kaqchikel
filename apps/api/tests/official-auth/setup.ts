import { preflightAuth } from "./authorization.js";
// No Prisma, Express, production env module or fixture import before this completes.
const { url } = await preflightAuth(process.env);
process.env.DATABASE_URL = url;
process.env.PGOPTIONS = "-c default_transaction_read_only=off -c statement_timeout=10000";
process.env.DOTENV_CONFIG_PATH = "__official_auth_no_dotenv__";
process.env.OFFICIAL_ASSESSMENTS_ENABLED = "true";
process.env.MAIL_MODE = "log";
process.env.S3_ENDPOINT = "http://127.0.0.1:1";
process.env.S3_ACCESS_KEY = "official-tests-disabled";
process.env.S3_SECRET_KEY = "official-tests-disabled";
process.env.S3_BUCKET = "official-tests-disabled";

