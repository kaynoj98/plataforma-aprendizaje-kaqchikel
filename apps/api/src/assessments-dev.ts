import { once } from "node:events";
import { existsSync } from "node:fs";

import { Client } from "pg";

import { officialAssessmentsEnabled } from "./modules/assessments/assessment.config.js";

const DATABASE = "kaqchikel_evaluaciones_dev";

const USERNAME = "kaqchikel_evaluaciones_dev_app";

const MIGRATION = "20261119090001_add_official_assessments_dev";

const CHECKSUM =
  "e2c0027912e4b286e1b4e4656c91bcf098c8e312e33ab4f21079d4f4b94e564a";

const PORT = 4001;

const HOST = "127.0.0.1";

const WEB_ORIGIN = "http://127.0.0.1:3002";

// ==========================================
// VALIDAR CONFIGURACIÓN
// ==========================================

function validateConfiguration(): string {
  const config = process.env;

  if (
    config.NODE_ENV !== "development" ||
    !officialAssessmentsEnabled(config) ||
    config.PORT !== String(PORT) ||
    config.WEB_ORIGIN !== WEB_ORIGIN ||
    config.APP_URL !== WEB_ORIGIN ||
    config.MAIL_MODE !== "log" ||
    config.S3_ENDPOINT !== "http://127.0.0.1:1"
  ) {
    throw new Error("DEV_CONFIGURATION_DENIED");
  }

  if (
    !config.DOTENV_CONFIG_PATH ||
    existsSync(config.DOTENV_CONFIG_PATH) ||
    config.DOTENV_CONFIG_OVERRIDE !== "false"
  ) {
    throw new Error("DEV_DOTENV_ISOLATION_REQUIRED");
  }

  if (!config.DATABASE_URL) {
    throw new Error("DEV_DATABASE_URL_REQUIRED");
  }

  return config.DATABASE_URL;
}

// ==========================================
// VERIFICAR POSTGRESQL
// ==========================================

async function verifyDatabase(connectionString: string): Promise<void> {
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=5000",
  });

  try {
    await client.connect();

    const identity = await client.query<{
      database: string;
      username: string;
      session_username: string;
      unsafe_role: boolean;
      recovery: boolean;
    }>(`
      SELECT
        current_database() AS database,
        current_user AS username,
        session_user AS session_username,
        pg_is_in_recovery() AS recovery,

        EXISTS (
          SELECT 1
          FROM pg_roles r
          WHERE pg_has_role(
            current_user,
            r.oid,
            'MEMBER'
          )
          AND (
            r.rolsuper
            OR r.rolcreatedb
            OR r.rolcreaterole
            OR r.rolreplication
            OR r.rolbypassrls
          )
        ) AS unsafe_role
    `);

    const row = identity.rows[0];

    if (
      !row ||
      row.database !== DATABASE ||
      row.username !== USERNAME ||
      row.session_username !== USERNAME ||
      row.unsafe_role !== false ||
      row.recovery !== false
    ) {
      throw new Error("DEV_DATABASE_IDENTITY_DENIED");
    }

    const migration = await client.query<{
      checksum: string;
    }>(
      `
        SELECT checksum
        FROM public._prisma_migrations
        WHERE migration_name = $1
          AND finished_at IS NOT NULL
          AND rolled_back_at IS NULL
      `,
      [MIGRATION],
    );

    if (
      migration.rows.length !== 1 ||
      migration.rows[0]?.checksum !== CHECKSUM
    ) {
      throw new Error("DEV_MIGRATION_CHECKSUM_MISMATCH");
    }

    const unresolved = await client.query<{
      total: number;
    }>(`
      SELECT COUNT(*)::int AS total
      FROM public._prisma_migrations
      WHERE finished_at IS NULL
        AND rolled_back_at IS NULL
    `);

    if (unresolved.rows[0]?.total !== 0) {
      throw new Error("DEV_UNRESOLVED_MIGRATIONS");
    }

    console.log("DEV_DATABASE_IDENTITY_OK");
    console.log("DEV_MIGRATION_CHECKSUM_OK");
    console.log("DEV_DATABASE_PREFLIGHT_OK");
  } finally {
    await client.end();
  }
}

// ==========================================
// ARRANQUE
// ==========================================

async function main(): Promise<void> {
  const mode = process.argv[2];

  if (mode !== "verify" && mode !== "serve") {
    throw new Error("DEV_INVALID_COMMAND");
  }

  const connectionString = validateConfiguration();

  await verifyDatabase(connectionString);

  if (mode === "verify") {
    return;
  }

  // Importar la aplicación únicamente después
  // de verificar el destino de PostgreSQL.

  const { app } = await import("./app.js");

  const { prisma } = await import("./lib/prisma.js");

  const server = app.listen(PORT, HOST);

  try {
    await once(server, "listening");
  } catch {
    await prisma.$disconnect();
    throw new Error("DEV_SERVER_START_FAILED");
  }

  console.log(`API de evaluaciones: http://${HOST}:${PORT}`);

  function shutdown(): void {
    server.close(async (error) => {
      try {
        await prisma.$disconnect();
        process.exitCode = error ? 1 : 0;
      } catch {
        process.exitCode = 1;
      }
    });
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch(() => {
  console.error(
    "No fue posible verificar o iniciar el entorno de evaluaciones.",
  );

  process.exitCode = 1;
});
