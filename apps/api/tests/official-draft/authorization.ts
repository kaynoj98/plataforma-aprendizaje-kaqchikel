import { Client } from "pg";
import {
  readConfig,
  verifyDestination,
} from "../official-support/isolation.js";

export const authorization = "B3_EDIT_RETAIN_SYNTHETIC_AND_AUDIT";
export function authorizeRun(env: NodeJS.ProcessEnv) {
  if (
    env.OFFICIAL_B3_WRITE_AUTHORIZATION !== authorization ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      env.OFFICIAL_B3_RUN_ID ?? "",
    )
  ) {
    throw new Error("OFFICIAL_B3_NOT_AUTHORIZED");
  }
  return { url: readConfig(env), runId: env.OFFICIAL_B3_RUN_ID! };
}

export async function preflight(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env);

  await verifyWritePrivileges(config.url);

  return config;
}

export async function verifyWritePrivileges(url: string, academic = false) {
  await verifyDestination(url);

  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=5000",
  });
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
      AND (SELECT bool_and(has_table_privilege(current_user,t,'INSERT') AND has_table_privilege(current_user,t,'DELETE'))
        FROM unnest(ARRAY['public.assessment_questions','public.assessment_options']) t)
      AND has_table_privilege(current_user,'public.assessments','UPDATE')
      AND has_table_privilege(current_user,'public.assessment_versions','UPDATE')
      AND has_function_privilege(current_user,'pg_catalog.pg_blocking_pids(integer)','EXECUTE')
      AND has_function_privilege(current_user,'pg_catalog.pg_stat_clear_snapshot()','EXECUTE')
      AND pg_blocking_pids(pg_backend_pid()) IS NOT NULL
      AND EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=pg_backend_pid())
      AS allowed
    `);
    if (result.rows[0]?.allowed !== true) throw new Error("permissions");
    if (academic) {
      const extra = await client.query<{ allowed: boolean }>(
        `SELECT bool_and(has_table_privilege(current_user,t,'INSERT'))
          AND has_table_privilege(current_user,'public.assessment_attempts','UPDATE')
          -- Row locks inside the attempt/review triggers also need UPDATE privilege.
          AND has_any_column_privilege(current_user,'public.enrollments','UPDATE')
          AND has_any_column_privilege(current_user,'public.assessment_submissions','UPDATE') AS allowed
          FROM unnest($1::text[]) t`,
        [["public.enrollments", "public.assessment_attempts", "public.assessment_responses",
          "public.assessment_submissions", "public.assessment_item_results", "public.assessment_grade_reviews"]],
      );
      if (extra.rows[0]?.allowed !== true) throw new Error("academic permissions");
    }
  } catch {
    throw new Error("OFFICIAL_B3_PRIVILEGES_FAILED_NO_GRANTS");
  } finally {
    await client.end().catch(() => undefined);
  }
}
