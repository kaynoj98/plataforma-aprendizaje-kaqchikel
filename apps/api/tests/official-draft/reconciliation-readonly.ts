import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";
import {
  readConfig,
  verifyDestination,
  assertIdentity,
} from "../official-support/isolation.js";
import { failedRun, type ReadOnlyEvidence } from "./reconciliation.js";

// No app, Prisma, write setup, or credential fallback. Only invoked by an authorized
// future closure adapter; importing this file does not open a connection.
export async function revalidateFailedRun(
  root: string,
  manifestSha256: string,
): Promise<ReadOnlyEvidence> {
  let client: Client | undefined;
  try {
    const raw = readFileSync(resolve(root, failedRun, "manifest.json"), "utf8");
    if (createHash("sha256").update(raw).digest("hex") !== manifestSha256)
      throw new Error("hash");
    const m = JSON.parse(raw) as {
      runId: string;
      owned: Record<string, string[]>;
      plannedContent: { questionId: string; optionIds: string[] }[];
      baseline: Record<string, { count: number; hash: string }>;
    };
    if (m.runId !== failedRun) throw new Error("run");
    const url = readConfig({
      ...process.env,
      NODE_ENV: "test",
      OFFICIAL_TEST_ENV: "disposable-development",
    });
    await verifyDestination(url);
    client = new Client({
      connectionString: url,
      connectionTimeoutMillis: 5000,
      options: "-c default_transaction_read_only=on -c statement_timeout=10000",
    });
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const identity = (
      await client.query(`
      SELECT current_database() AS database,current_user AS username,session_user,
        host(inet_server_addr()) AS address,inet_server_port() AS port,
        current_setting('server_version_num') AS version,pg_is_in_recovery() AS recovery,
        current_setting('transaction_read_only') AS read_only,
        EXISTS(SELECT 1 FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
          AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)) AS unsafe_role`)
    ).rows[0];

    assertIdentity(identity);
    if (identity.read_only !== "on") throw new Error("mode");
    const migration = await client.query(
      `
  SELECT
    count(*) = 1
    AND COALESCE(
      bool_and(
        checksum = $2
        AND finished_at IS NOT NULL
      ),
      false
    ) AS valid
  FROM "_prisma_migrations"
  WHERE migration_name = $1
    AND rolled_back_at IS NULL
`,
      [
        "20261119090000_add_official_assessments",
        "c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc",
      ],
    );

    if (migration.rows[0]?.valid !== true) {
      throw new Error("migration_checksum");
    }

    const own = structuredClone(m.owned);
    own.assessment_questions = m.plannedContent
      .slice(0, 2)
      .map((q) => q.questionId);
    own.assessment_options = m.plannedContent
      .slice(0, 2)
      .flatMap((q) => q.optionIds);

    const expected: Record<string, number> = {
      users: 1,
      sessions: 2,
      courses: 1,
      course_levels: 1,
      course_units: 1,
      assessments: 1,
      assessment_versions: 2,
      assessment_questions: 2,
      assessment_options: 4,
      audit_logs: 2,
    };
    const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
    const tables = (
      await client.query(`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`)
    ).rows;
    let intact =
      tables.length === 38 &&
      JSON.stringify(tables.map((t) => t.name)) ===
        JSON.stringify(Object.keys(m.baseline));
    let totalNew = 0;
    for (const { name } of tables) {
      const ids = own[name] ?? [],
        args = ids.length ? [ids] : [];
      const table = "public." + quote(name);
      const count = (
        await client.query("SELECT count(*)::integer AS n FROM " + table)
      ).rows[0].n as number;
      if (count > 20000) throw new Error("limit");
      const filter = ids.length ? " WHERE NOT(t.id=ANY($1::uuid[]))" : "";
      const history = (
        await client.query(
          "SELECT count(*)::integer AS count,md5(coalesce(string_agg(h,'' ORDER BY h),'')) AS hash " +
            "FROM (SELECT md5(to_jsonb(t)::text) AS h FROM " +
            table +
            " t" +
            filter +
            ") x",
          args,
        )
      ).rows[0];
      const base = m.baseline[name];
      if (
        !base ||
        history.count !== base.count ||
        history.hash !== base.hash ||
        count - history.count !== (expected[name] ?? 0)
      )
        intact = false;
      totalNew += count - history.count;
    }
    const user = own.users![0],
      assessment = own.assessments![0],
      versions = own.assessment_versions!;
    const state = (
      await client.query(
        `
      SELECT
        (SELECT count(*)::integer FROM users WHERE id=$1::uuid AND role='ADMIN'
          AND status='DISABLED' AND disabled_at IS NOT NULL) AS disabled,
        (
          SELECT count(*)::integer
          FROM sessions
          WHERE user_id = $1::uuid
            AND revoked_at IS NOT NULL
            AND id = ANY($8::uuid[])
        ) AS revoked,

        (
          SELECT
            count(*) = 2
            AND bool_and(revoked_at IS NOT NULL)
            AND bool_and(id = ANY($8::uuid[]))
          FROM sessions
          WHERE user_id = $1::uuid
        ) AS sessions_ok,
        EXISTS(SELECT 1 FROM assessments WHERE id=$2::uuid AND author_id=$1::uuid
          AND revision=2 AND status='PUBLISHED' AND published_version_id=$3::uuid
          AND course_id=$5::uuid AND level_id=$6::uuid AND unit_id=$7::uuid) AS assessment_ok,
        EXISTS(SELECT 1 FROM assessment_versions WHERE id=$3::uuid AND assessment_id=$2::uuid AND number=1 AND sealed_at IS NOT NULL)
        AND EXISTS(SELECT 1 FROM assessment_versions WHERE id=$4::uuid AND assessment_id=$2::uuid AND number=2 AND sealed_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM assessment_questions WHERE version_id=$4::uuid) AS versions_ok,
        (SELECT
          count(*) = 2
          AND count(DISTINCT q.position) = 2
        FROM assessment_questions q
        WHERE q.version_id = $3::uuid
          AND q.position IN (0, 1)
          AND q.weight = 1.2345
          AND q.type = 'MULTIPLE_CHOICE'
          AND jsonb_typeof(q.rubric) = 'object'
          AND EXISTS (
            SELECT 1
            FROM assessment_options o
            WHERE o.question_id = q.id
              AND o.id::text = q.rubric->>'correctOptionKey'
          )
          AND (
            SELECT
              count(*) = 2
              AND count(DISTINCT o.position) = 2
              AND bool_and(o.position IN (0, 1))
            FROM assessment_options o
            WHERE o.question_id = q.id
          )
      ) AS questions_ok,
        (
          SELECT
            count(*) = 2
            AND count(*) FILTER (
              WHERE action = 'ASSESSMENT_CREATED'
                AND old_values->>'revision' IS NULL
                AND new_values->>'revision' = '1'
            ) = 1
            AND count(*) FILTER (
              WHERE action = 'ASSESSMENT_DRAFT_UPDATED'
                AND old_values->>'revision' = '1'
                AND new_values->>'revision' = '2'
            ) = 1
          FROM audit_logs
          WHERE actor_user_id = $1::uuid
            AND entity_id = $2::uuid
        ) AS audits_ok,
        EXISTS(SELECT 1 FROM courses WHERE id=$5::uuid AND created_by_id=$1::uuid AND status='DRAFT')
        AND EXISTS(SELECT 1 FROM course_levels WHERE id=$6::uuid AND course_id=$5::uuid AND status='DRAFT')
        AND EXISTS(SELECT 1 FROM course_units WHERE id=$7::uuid AND level_id=$6::uuid AND status='DRAFT') AS hierarchy_ok
    `,
        [
          user,
          assessment,
          versions[0],
          versions[1],
          own.courses![0],
          own.course_levels![0],
          own.course_units![0],
          own.sessions,
        ],
      )
    ).rows[0];

    await client.query("ROLLBACK");
    return {
      runId: failedRun,
      manifestSha256,
      identityAndChecksum: true,
      readOnly: true,
      allPreexistingRowsUnchanged: intact,
      tablesChecked: tables.length,
      identifiedNewRows: totalNew,
      disabledUsers: state.disabled,
      revokedSessions: state.revoked,
      exactExpectedState:
        state.assessment_ok &&
        state.versions_ok &&
        state.questions_ok &&
        state.audits_ok &&
        state.hierarchy_ok &&
        state.sessions_ok === true,
    };
  } catch {
    throw new Error("B3_CLOSE_READ_ONLY_CHECK_FAILED");
  } finally {
    await client?.end().catch(() => undefined);
  }
}
