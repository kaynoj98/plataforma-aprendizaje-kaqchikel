import { Client } from "pg";

export const target = Object.freeze({
  database: "kaqchikel_ensayo_20261119_72a1b2c3",
  role: "kaqchikel_ensayo_72a1b2c3",
  host: "localhost",
  port: "5433",
  serverPort: 5432,
  serverAddress: "172.19.0.3",
  serverVersion: "180004",
});
const failure = () =>
  new Error(
    "OFFICIAL_TEST_ISOLATION: configuración o identidad de ensayo no autorizada.",
  );
export function readConfig(env: NodeJS.ProcessEnv): string {
  if (
    env.NODE_ENV !== "test" ||
    env.OFFICIAL_TEST_ENV !== "disposable-development"
  )
    throw failure();
  const raw = env.OFFICIAL_TEST_DATABASE_URL;
  if (!raw) throw failure();
  try {
    const url = new URL(raw);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      url.hostname !== target.host ||
      url.port !== target.port ||
      url.pathname !== "/" + target.database ||
      decodeURIComponent(url.username) !== target.role ||
      !url.password ||
      url.search !== "" ||
      url.hash !== ""
    )
      throw failure();
  } catch {
    throw failure();
  }
  return raw;
}
export interface Identity {
  database: string;
  username: string;
  session_user: string;
  address: string;
  port: number;
  version: string;
  recovery: boolean;
  unsafe_role: boolean;
}
export function assertIdentity(row: Identity | undefined): void {
  if (
    !row ||
    row.database !== target.database ||
    row.username !== target.role ||
    row.session_user !== target.role ||
    row.address !== target.serverAddress ||
    row.port !== target.serverPort ||
    row.version !== target.serverVersion ||
    row.recovery !== false ||
    row.unsafe_role !== false
  )
    throw failure();
}
export async function verifyDestination(
  connectionString: string,
): Promise<void> {
  readConfig({
    NODE_ENV: "test",
    OFFICIAL_TEST_ENV: "disposable-development",
    OFFICIAL_TEST_DATABASE_URL: connectionString,
  });
  // Dedicated pg connection, before importing app.ts, env.ts or the Prisma singleton.
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=5000",
  });
  try {
    await client.connect();
    const result = await client.query<Identity>(`
      SELECT current_database() AS database, current_user AS username,
        session_user, host(inet_server_addr()) AS address, inet_server_port() AS port,
        current_setting('server_version_num') AS version, pg_is_in_recovery() AS recovery,
        EXISTS (SELECT 1 FROM pg_roles r
          WHERE pg_has_role(current_user, r.oid, 'MEMBER')
          AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
        ) AS unsafe_role
    `);
    assertIdentity(result.rows[0]);
    const migration = await client.query<{ checksum: string }>(
      'SELECT checksum FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
      ["20261119090000_add_official_assessments"],
    );
    if (
      migration.rows.length !== 1 ||
      migration.rows[0]?.checksum !==
        "c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc"
    )
      throw failure();
  } catch {
    throw failure();
  } finally {
    // Never propagate pg errors containing credentials or connection data.
    await client.end().catch(() => undefined);
  }
}
