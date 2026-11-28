import { Client } from "pg";
import { readConfig, verifyDestination } from "../official-support/isolation.js";
export const authorization = "A2.2_TEMPORARY_USERS_AND_SESSIONS";
export function authorizeRun(env: NodeJS.ProcessEnv) {
  if (env.OFFICIAL_AUTH_WRITE_AUTHORIZATION !== authorization ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OFFICIAL_AUTH_RUN_ID ?? "")) {
    throw new Error("OFFICIAL_AUTH_NOT_AUTHORIZED");
  }
  return { url: readConfig(env), runId: env.OFFICIAL_AUTH_RUN_ID! };
}
export async function preflightAuth(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env); // Must fail before even creating a connection.
  await verifyDestination(config.url);
  const client = new Client({ connectionString: config.url, connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=5000" });
  try {
    await client.connect();
    const result = await client.query<{ allowed: boolean }>(`
      SELECT
        (SELECT bool_and(has_table_privilege(current_user,c.oid,'SELECT')
          AND NOT row_security_active(c.oid))
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relkind IN ('r','p'))
        AND has_table_privilege(current_user,'public.users','INSERT')
        AND has_table_privilege(current_user,'public.users','UPDATE')
        AND has_table_privilege(current_user,'public.users','DELETE')
        AND has_table_privilege(current_user,'public.sessions','INSERT')
        AND has_table_privilege(current_user,'public.sessions','UPDATE')
        AND has_table_privilege(current_user,'public.sessions','DELETE') AS allowed
    `);
    if (result.rows[0]?.allowed !== true) throw new Error("permission");
  } catch { throw new Error("OFFICIAL_AUTH_PRIVILEGES_FAILED_NO_GRANTS_ATTEMPTED"); }
  finally { await client.end().catch(() => undefined); }
  return config;
}

