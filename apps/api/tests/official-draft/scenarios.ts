import { randomUUID } from "node:crypto";
import { Client } from "pg";
import request from "supertest";
import { replaceDraft } from "../../src/modules/assessments/assessment.draft-repository.js";
import { editDraftSchema } from "../../src/modules/assessments/assessment.draft-schema.js";
import { assertIdentity } from "../official-support/isolation.js";
import { authorizeRun } from "./authorization.js";
import { checked, observe, inventory, identitySql } from "./database.js";
import { isExpectedRollback, sameInventory, type Journal } from "./plan.js";

const ensure = (ok: boolean, code: string) => {
  if (!ok) throw new Error(code);
};
type Agent = ReturnType<typeof request.agent>;
import { config, type Body, type Fixtures } from "./fixtures.js";
import { recordHttp, sqlDiagnostic } from "./diagnostics.js";
async function contents(versionId: string) {
  return observe(async (c) => {
    const questions = await c.query(
      `
      SELECT id,type,position,prompt,feedback,weight::text AS weight,rubric
      FROM assessment_questions WHERE version_id=$1::uuid ORDER BY position,id`,
      [versionId],
    );
    const result = [];
    for (const row of questions.rows) {
      const options = await c.query(
        "SELECT id,position,label FROM assessment_options WHERE question_id=$1::uuid ORDER BY position,id",
        [row.id],
      );
      result.push({ ...row, options: options.rows });
    }
    return result;
  });
}
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );

export async function scenarios(
  first: Agent,
  second: Agent,
  actor: string,
  log: Journal,
  fixtures: Fixtures,
) {
  const id = log.state.owned.assessments![0]!,
    sealed = log.state.owned.assessment_versions![0]!;
  const path = "/api/v1/admin/assessments/" + id + "/draft";
  let version = sealed,
    revision = 1,
    auditCount = 0;
  const { planned, bodies } = fixtures;
  log.state.plannedContent = planned.map((item) => ({
    questionId: item.id,
    optionIds: item.options.map((o) => o.id),
  }));
  log.save("before-draft-edits");
  const send = (agent: Agent, body: Body) =>
    agent
      .put(path)
      .set("Origin", "http://localhost:3000")
      .send(body)
      .timeout(10000);
  const verify = async (body: Body) => {
    ensure(
      canonical(await contents(version)) === canonical(body.questions),
      "PERSISTED_DEFINITION_MISMATCH",
    );
    await observe(async (c) => {
      const row = await c.query(
        "SELECT revision FROM assessments WHERE id=$1::uuid",
        [id],
      );
      ensure(row.rows[0]?.revision === revision, "REVISION");
      const v = await c.query(
        "SELECT title FROM assessment_versions WHERE id=$1::uuid",
        [version],
      );
      ensure(v.rows[0]?.title === body.title, "TITLE");
      const audits = await c.query(
        "SELECT id,new_values FROM audit_logs WHERE entity_id=$1::uuid AND action='ASSESSMENT_DRAFT_UPDATED' ORDER BY created_at,id",
        [id],
      );
      ensure(audits.rows.length === auditCount, "AUDIT_COUNT");
      const last = audits.rows.at(-1);
      ensure(
        last?.new_values.revision === revision &&
          canonical(last?.new_values.draftVersion.questions) ===
            canonical(body.questions),
        "AUDIT_CONTENT",
      );
      log.state.owned.audit_logs = [
        ...log.state.owned.audit_logs!.slice(0, 1),
        ...audits.rows.map((row) => row.id),
      ];
    });
    log.save("draft-persistence-verified");
  };
  const update = async (scenario: keyof Fixtures["bodies"]) => {
    const body = bodies[scenario];
    ensure(body.expectedRevision === revision, "REVISION");
    log.save("before-put-" + scenario);
    const response = await send(first, body);
    recordHttp(log, response, 200);
    ensure(response.status === 200, "PUT");
    revision++;
    auditCount++;
    await verify(body);
  };
  await update("initial"); // Complete new definition.
  // Seal only our populated fixture with the same lock protocol; no publication endpoint.
  log.save("before-sealed-fixture");
  await checked(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assessments WHERE id=${id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM assessment_versions WHERE id=${sealed}::uuid FOR UPDATE`;
    await tx.assessmentVersion.update({
      where: { id: sealed },
      data: { sealedAt: new Date() },
    });
    await tx.assessment.update({
      where: { id },
      data: { status: "PUBLISHED", publishedVersionId: sealed },
    });
  });
  const sealedHash = await observe(
    async (c) =>
      (
        await c.query(
          "SELECT md5(to_jsonb(v)::text) AS hash FROM assessment_versions v WHERE id=$1::uuid",
          [sealed],
        )
      ).rows[0]?.hash,
  );
  const sealedContent = canonical(await contents(sealed));
  log.save("sealed-fixture-verified");
  const unchanged = async (
    scenario: string,
    action: () => Promise<{ status: number }>,
    status: number,
  ) => {
    log.save("negative-" + scenario);
    const before = await observe((c) => inventory(c));
    const response = await action();
    recordHttp(log, response, status);
    ensure(response.status === status, "NEGATIVE_STATUS");
    ensure(
      sameInventory(before, await observe((c) => inventory(c))),
      "NEGATIVE_WROTE",
    );
  };
  await unchanged(
    "sealed",
    () => send(first, { ...config, expectedRevision: revision, questions: [] }),
    409,
  );
  version = randomUUID();
  log.state.owned.assessment_versions!.push(version);
  log.save("before-new-draft-fixture");
  await checked(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assessments WHERE id=${id}::uuid FOR UPDATE`;
    await tx.assessmentVersion.create({
      data: {
        id: version,
        assessmentId: id,
        number: 2,
        title: config.title,
        instructions: "",
        algorithm: "official-v1",
      },
    });
  });
  log.save("new-draft-fixture-confirmed");
  await unchanged(
    "foreign",
    () =>
      send(first, {
        ...config,
        expectedRevision: revision,
        questions: [planned[0]!],
      }),
    400,
  );
  await unchanged(
    "revision",
    () =>
      send(first, { ...config, expectedRevision: revision - 1, questions: [] }),
    409,
  );
  await unchanged(
    "origin",
    () =>
      first
        .put(path)
        .set("Origin", "https://evil.invalid")
        .send({ ...config, expectedRevision: revision, questions: [] }),
    403,
  );
  await unchanged(
    "multimedia",
    () =>
      first
        .put(path)
        .set("Origin", "http://localhost:3000")
        .send({
          ...config,
          expectedRevision: revision,
          questions: [{ ...planned[2], type: "IMAGE_RECOGNITION" }],
        }),
    400,
  );
  await update("replacement");
  const reduced = bodies.removal.questions[0]!;
  await update("removal"); // Retire one question and three options, verify exact rows.
  await update("incomplete"); // Incomplete draft.
  await update("restored"); // Nonempty state required to prove late rollback.
  log.save("before-draft-rollback");
  const beforeRollback = await observe((c) => inventory(c));
  let rejected = false;
  try {
    await replaceDraft(id, actor, {
      ...editDraftSchema.parse({
        ...config,
        expectedRevision: revision,
        questions: [reduced],
      }),
      opensAt: new Date("2030-01-02T00:00:00Z"),
      closesAt: new Date("2030-01-01T00:00:00Z"),
    });
  } catch (error) {
    log.state.diagnostics ??= [];
    log.state.diagnostics.push(sqlDiagnostic(error));
    log.save();
    rejected = isExpectedRollback(error);
  }
  ensure(rejected, "ROLLBACK_SQLSTATE_CONSTRAINT");
  ensure(
    sameInventory(beforeRollback, await observe((c) => inventory(c))),
    "ROLLBACK_CHANGED_ROWS",
  );
  log.state.draftRollback = true;
  log.save("draft-rollback-verified");

  // Separate pg blocker, independently authenticated HTTP agents and real DB wait evidence.
  const blocker = new Client({
    connectionString: authorizeRun(process.env).url,
    connectionTimeoutMillis: 5000,
    options: "-c statement_timeout=4000",
  });
  const a = bodies.raceA;
  const b = bodies.raceB;
  let replies:
    | Promise<PromiseSettledResult<Awaited<ReturnType<typeof send>>>[]>
    | undefined;
  let coordinated = false;
  log.save("before-race");
  try {
    await blocker.connect();
    await blocker.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    assertIdentity((await blocker.query(identitySql)).rows[0]);
    await blocker.query(
      "SELECT id FROM assessments WHERE id=$1::uuid FOR UPDATE",
      [id],
    );
    const pid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0]
      .pid;

    // Attach rejection handling immediately; never leave HTTP operations running after releasing lock.
    replies = Promise.allSettled([
      send(first, a).then((r) => r),
      send(second, b).then((r) => r),
    ]);

    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      await blocker.query("SELECT pg_stat_clear_snapshot()");
      const waiting = await blocker.query(
        `
        WITH RECURSIVE blocked(pid) AS (
          SELECT pid FROM pg_stat_activity WHERE $1::integer=ANY(pg_blocking_pids(pid))
          UNION SELECT p.pid FROM pg_stat_activity p JOIN blocked b ON b.pid=ANY(pg_blocking_pids(p.pid))
        ) SELECT count(DISTINCT pid)::integer AS count FROM blocked`,
        [pid],
      );
      if (waiting.rows[0]?.count === 2) {
        coordinated = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } catch {
    coordinated = false;
  } finally {
    await blocker.query("ROLLBACK").catch(() => undefined);
    await blocker.end().catch(() => undefined);
  }

  const settled = replies ? await replies : [];
  const results = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );

  for (const result of results) recordHttp(log, result, [200, 409]);

  ensure(
    coordinated &&
      results.length === 2 &&
      results
        .map((r) => r.status)
        .sort()
        .join(",") === "200,409",
    "RACE_FAILED",
  );

  revision++;
  auditCount++;

  const winner = results[0]!.status === 200 ? a : b;
  await verify(winner);
  ensure(
    canonical(await contents(sealed)) === sealedContent,
    "SEALED_CONTENT_CHANGED",
  );

  const afterHash = await observe(
    async (c) =>
      (
        await c.query(
          "SELECT md5(to_jsonb(v)::text) AS hash FROM assessment_versions v WHERE id=$1::uuid",
          [sealed],
        )
      ).rows[0]?.hash,
  );

  ensure(afterHash === sealedHash, "SEALED_VERSION_CHANGED");
  log.state.owned.assessment_questions = [
    ...planned.slice(0, 2),
    ...winner.questions,
  ].map((q) => q.id);

  log.state.owned.assessment_options = [
    ...planned.slice(0, 2),
    ...winner.questions,
  ].flatMap((q) => q.options.map((o) => o.id));

  log.state.raceVerified = true;
  log.save("race-and-sealed-history-verified");
}
