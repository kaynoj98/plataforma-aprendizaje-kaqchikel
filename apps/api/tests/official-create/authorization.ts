import { Client } from "pg";
import { readConfig, verifyDestination } from "../official-support/isolation.js";

export const authorization = "B1_CREATE_RETAIN_SYNTHETIC_AND_AUDIT";
export function authorizeRun(env: NodeJS.ProcessEnv) {
  if (env.OFFICIAL_B1_WRITE_AUTHORIZATION !== authorization ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OFFICIAL_B1_RUN_ID ?? "")) {
    throw new Error("OFFICIAL_B1_NOT_AUTHORIZED");
  }
  return { url: readConfig(env), runId: env.OFFICIAL_B1_RUN_ID! };
}

export async function preflight(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env);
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
      AND (SELECT bool_and(has_table_privilege(current_user,t,'INSERT'))
        FROM unnest(ARRAY['public.users','public.sessions','public.courses','public.course_levels',
          'public.course_units','public.assessments','public.assessment_versions','public.audit_logs']) t)
      AND has_table_privilege(current_user,'public.users','UPDATE')
      AND has_table_privilege(current_user,'public.sessions','UPDATE')
      AND (SELECT bool_and(has_any_column_privilege(current_user,t,'UPDATE'))
        FROM unnest(ARRAY['public.courses','public.course_levels','public.course_units']) t)
      AS allowed
    `);
    if (result.rows[0]?.allowed !== true) throw new Error("permissions");
  } catch { throw new Error("OFFICIAL_B1_PRIVILEGES_FAILED_NO_GRANTS"); }
  finally { await client.end().catch(() => undefined); }
  return config;
}
