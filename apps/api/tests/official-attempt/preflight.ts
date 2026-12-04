import { Client } from "pg";
import {
  readConfig,
  assertIdentity,
  type Identity,
} from "../official-support/isolation.js";
import { verifyWritePrivileges } from "../official-draft/authorization.js";

async function main(): Promise<void> {
  const activeAuthorizations = Object.keys(process.env).filter(
    (key) =>
      /^OFFICIAL_.*_(RUN_ID|AUTHORIZATION)$/.test(key) &&
      process.env[key] !== undefined,
  );

  if (activeAuthorizations.length !== 0) {
    throw new Error("D2_PREFLIGHT_ACTIVE_AUTHORIZATION");
  }

  const url = readConfig({
    ...process.env,

    NODE_ENV: "test",

    OFFICIAL_TEST_ENV: "disposable-development",
  });

  // Verifica destino, migracion y permisos.
  // No concede permisos ni modifica registros.

  await verifyWritePrivileges(url, true);

  console.log("D2_IDENTITY_MIGRATION_PRIVILEGES_OK");

  const client = new Client({
    connectionString: url,

    connectionTimeoutMillis: 5000,

    options:
      "-c default_transaction_read_only=on " + "-c statement_timeout=5000",
  });

  try {
    await client.connect();

    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const identity = await client.query<
      Identity & {
        read_only: string;
      }
    >(`
      SELECT
        current_database() AS database,
        current_user AS username,
        session_user,
        host(inet_server_addr()) AS address,
        inet_server_port() AS port,

        current_setting(
          'server_version_num'
        ) AS version,

        pg_is_in_recovery() AS recovery,

        current_setting(
          'transaction_read_only'
        ) AS read_only,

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
            OR r.rolcreaterole
            OR r.rolcreatedb
            OR r.rolreplication
            OR r.rolbypassrls
          )
        ) AS unsafe_role
    `);

    const row = identity.rows[0];

    assertIdentity(row);

    if (identity.rows.length !== 1 || row?.read_only !== "on") {
      throw new Error("D2_PREFLIGHT_NOT_READ_ONLY");
    }

    const connections = await client.query<{
      total: number;
    }>(`
      SELECT count(*)::int AS total
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND backend_type = 'client backend'
    `);

    const limits = await client.query<{
      role_limit: number;
      database_limit: number;
      max_connections: number;
    }>(`
      SELECT
        r.rolconnlimit AS role_limit,
        d.datconnlimit AS database_limit,

        current_setting(
          'max_connections'
        )::int AS max_connections

      FROM pg_roles r
      CROSS JOIN pg_database d

      WHERE r.rolname = current_user
        AND d.datname = current_database()
    `);

    const limit = limits.rows[0];

    const otherConnections = connections.rows[0]?.total;

    console.log(
      JSON.stringify(
        {
          database: row.database,
          username: row.username,
          address: row.address,
          port: row.port,
          version: row.version,

          readOnly: row.read_only === "on",

          otherConnections,

          connectionLimits: limit,
        },

        null,
        2,
      ),
    );

    if (otherConnections !== 0) {
      throw new Error("D2_PREFLIGHT_OTHER_CONNECTIONS");
    }

    if (
      !limit ||
      (limit.role_limit !== -1 && limit.role_limit < 4) ||
      (limit.database_limit !== -1 && limit.database_limit < 4) ||
      limit.max_connections < 4
    ) {
      throw new Error("D2_PREFLIGHT_CONNECTION_LIMIT");
    }

    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }

  console.log("D2_PREFLIGHT_OK_READ_ONLY_NO_WRITES");
}

main().catch(() => {
  console.error("D2_PREFLIGHT_FAILED_NO_WRITES");

  process.exitCode = 1;
});
