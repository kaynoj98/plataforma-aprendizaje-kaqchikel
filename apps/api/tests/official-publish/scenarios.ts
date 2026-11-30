import { randomUUID } from "node:crypto";
import { Client } from "pg";
import request from "supertest";
import { assertIdentity } from "../official-support/isolation.js";
import { sameInventory, type Journal } from "../official-draft/plan.js";
import { authorizeRun } from "./authorization.js";
import { checked, observe, inventory, identitySql } from "./database.js";
import { draftBody, type PublicationFixtures } from "./fixtures.js";
import { transactionControl } from "./transaction-control.js";
import { prisma } from "../../src/lib/prisma.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { publishAssessment } from "../../src/modules/assessments/assessment.publish-repository.js";
import { sqlDiagnostic } from "../official-draft/diagnostics.js";

type Agent = ReturnType<typeof request.agent>;

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );

async function snapshot(id: string) {
  return observe(async (client) => {
    const assessment = await client.query<{
      id: string;
      status: string;
      revision: number;
      published_version_id: string | null;
    }>(
      `
      SELECT id, status, revision, published_version_id
      FROM assessments
      WHERE id = $1::uuid
      `,
      [id],
    );

    const versions = await client.query<{
      id: string;
      number: number;
      sealed_at: Date | null;
      definition: unknown;
    }>(
      `
      SELECT
        id,
        number,
        sealed_at,
        to_jsonb(v) - 'sealed_at' AS definition
      FROM assessment_versions v
      WHERE assessment_id = $1::uuid
      ORDER BY number, id
      `,
      [id],
    );

    const questions = await client.query<{
      id: string;
      version_id: string;
      definition: unknown;
    }>(
      `
      SELECT
        q.id,
        q.version_id,
        to_jsonb(q) AS definition
      FROM assessment_questions q
      JOIN assessment_versions v
        ON v.id = q.version_id
      WHERE v.assessment_id = $1::uuid
      ORDER BY q.version_id, q.position, q.id
      `,
      [id],
    );

    const options = await client.query<{
      id: string;
      question_id: string;
      definition: unknown;
    }>(
      `
      SELECT
        o.id,
        o.question_id,
        to_jsonb(o) AS definition
      FROM assessment_options o
      JOIN assessment_questions q
        ON q.id = o.question_id
      JOIN assessment_versions v
        ON v.id = q.version_id
      WHERE v.assessment_id = $1::uuid
      ORDER BY o.question_id, o.position, o.id
      `,
      [id],
    );

    const audits = await client.query<{
      id: string;
      action: string;
      actor_user_id: string | null;
      old_values: unknown;
      new_values: unknown;
    }>(
      `
      SELECT
        id,
        action,
        actor_user_id,
        old_values,
        new_values
      FROM audit_logs
      WHERE entity_id = $1::uuid
        AND entity_type = 'Assessment'
      ORDER BY created_at, id
      `,
      [id],
    );

    ensure(assessment.rows.length === 1, "C3_ASSESSMENT_NOT_FOUND");

    return {
      assessment: assessment.rows[0]!,
      versions: versions.rows,
      questions: questions.rows,
      options: options.rows,
      audits: audits.rows,
    };
  });
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function versionContent(state: Snapshot, versionId: string) {
  const version = state.versions.find((v) => v.id === versionId);

  ensure(version, "C3_VERSION_NOT_FOUND");

  const questions = state.questions.filter((q) => q.version_id === versionId);

  const questionIds = new Set(questions.map((q) => q.id));

  return {
    definition: version.definition,
    questions,

    options: state.options.filter((o) => questionIds.has(o.question_id)),
  };
}

function recordOwned(log: Journal, state: Snapshot) {
  log.state.owned.assessments = [state.assessment.id];

  log.state.owned.assessment_versions = state.versions.map((v) => v.id);

  log.state.owned.assessment_questions = state.questions.map((q) => q.id);

  log.state.owned.assessment_options = state.options.map((o) => o.id);

  log.state.owned.audit_logs = state.audits.map((a) => a.id);
}

async function verifyPublication(
  id: string,
  actorId: string,
  versionId: string,
  before: Snapshot,
  log: Journal,
) {
  const after = await snapshot(id);

  ensure(after.assessment.status === "PUBLISHED", "C3_PUBLICATION_STATUS");

  ensure(
    after.assessment.revision === before.assessment.revision + 1,
    "C3_PUBLICATION_REVISION",
  );

  ensure(
    after.assessment.published_version_id === versionId,
    "C3_PUBLICATION_POINTER",
  );

  const version = after.versions.find((v) => v.id === versionId);

  ensure(version && version.sealed_at !== null, "C3_VERSION_NOT_SEALED");

  ensure(
    after.versions.length === before.versions.length,
    "C3_UNEXPECTED_VERSION",
  );

  ensure(
    canonical(versionContent(before, versionId)) ===
      canonical(versionContent(after, versionId)),
    "C3_PUBLICATION_CHANGED_CONTENT",
  );

  // Protect every previously sealed version.

  for (const historical of before.versions) {
    if (historical.sealed_at === null) {
      continue;
    }

    const preserved = after.versions.find((v) => v.id === historical.id);

    ensure(
      canonical(preserved) === canonical(historical),
      "C3_HISTORICAL_VERSION_CHANGED",
    );

    ensure(
      canonical(versionContent(before, historical.id)) ===
        canonical(versionContent(after, historical.id)),
      "C3_HISTORICAL_CONTENT_CHANGED",
    );
  }

  // Verify exactly one new publication audit.

  const previousAuditIds = new Set(before.audits.map((a) => a.id));

  const newAudits = after.audits.filter((a) => !previousAuditIds.has(a.id));

  ensure(
    newAudits.length === 1 && after.audits.length === before.audits.length + 1,
    "C3_PUBLICATION_AUDIT_COUNT",
  );

  const audit = newAudits[0]!;

  ensure(
    audit.action === "ASSESSMENT_PUBLISHED" && audit.actor_user_id === actorId,
    "C3_PUBLICATION_AUDIT_ACTOR",
  );

  const oldValues = audit.old_values as {
    status: string;
    revision: number;
    publishedVersionId: string | null;
    draftVersionId: string;
    sealedAt: string | null;
  };

  const newValues = audit.new_values as {
    status: string;
    revision: number;
    publishedVersionId: string;
    versionNumber: number;
    sealedAt: string;
  };

  ensure(
    oldValues?.status === before.assessment.status &&
      oldValues?.revision === before.assessment.revision &&
      oldValues?.publishedVersionId ===
        before.assessment.published_version_id &&
      oldValues?.draftVersionId === versionId &&
      oldValues?.sealedAt === null,
    "C3_PUBLICATION_AUDIT_BEFORE",
  );

  ensure(
    newValues?.status === "PUBLISHED" &&
      newValues?.revision === after.assessment.revision &&
      newValues?.publishedVersionId === versionId &&
      newValues?.versionNumber === version.number &&
      Date.parse(newValues?.sealedAt) === version.sealed_at.getTime(),
    "C3_PUBLICATION_AUDIT_AFTER",
  );

  ensure(
    canonical(after.audits.filter((a) => previousAuditIds.has(a.id))) ===
      canonical(before.audits),
    "C3_PREVIOUS_AUDIT_CHANGED",
  );

  recordOwned(log, after);

  log.save("c3-publication-persistence-verified");

  return after;
}

type HttpResult = {
  status: number;
  body: {
    error?: {
      code?: string;
    };
  };
};

async function coordinatedRace(
  id: string,
  first: () => PromiseLike<HttpResult>,
  second: () => PromiseLike<HttpResult>,
) {
  const { url } = authorizeRun(process.env);

  const blocker = new Client({
    connectionString: url,

    connectionTimeoutMillis: 5000,

    options: "-c statement_timeout=4000",
  });

  let coordinated = false;
  let maxWaiting = 0;

  let replies: Promise<PromiseSettledResult<HttpResult>[]> | undefined;

  try {
    await blocker.connect();

    await blocker.query("BEGIN ISOLATION LEVEL READ COMMITTED");

    const identity = await blocker.query(identitySql);

    assertIdentity(identity.rows[0]);

    ensure(identity.rows[0]?.read_only === "off", "C3_RACE_TRANSACTION_MODE");

    const locked = await blocker.query(
      `
      SELECT id
      FROM assessments
      WHERE id = $1::uuid
      FOR UPDATE
      `,
      [id],
    );

    ensure(locked.rowCount === 1, "C3_RACE_LOCK_TARGET");

    const backend = await blocker.query<{
      pid: number;
    }>("SELECT pg_backend_pid() AS pid");

    const pid = backend.rows[0]!.pid;

    replies = Promise.allSettled([
      Promise.resolve(first()),
      Promise.resolve(second()),
    ]);

    const deadline = Date.now() + 1800;

    while (Date.now() < deadline) {
      await blocker.query("SELECT pg_stat_clear_snapshot()");

      const waiting = await blocker.query<{
        count: number;
      }>(
        `
        WITH RECURSIVE blocked(pid) AS (
          SELECT pid
          FROM pg_stat_activity
          WHERE $1::integer =
            ANY(pg_blocking_pids(pid))

          UNION

          SELECT p.pid
          FROM pg_stat_activity p
          JOIN blocked b
            ON b.pid =
              ANY(pg_blocking_pids(p.pid))
        )
        SELECT count(DISTINCT pid)::integer AS count
        FROM blocked
        `,
        [pid],
      );

      maxWaiting = Math.max(maxWaiting, waiting.rows[0]?.count ?? 0);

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

  console.log({
    kind: "c3-concurrency-diagnostic",

    coordinated,

    maxWaiting,

    responses: settled.map((result) =>
      result.status === "fulfilled"
        ? {
            fulfilled: true,
            httpStatus: result.value.status,
          }
        : {
            fulfilled: false,
          },
    ),
  });

  ensure(coordinated && settled.length === 2, "C3_RACE_NOT_COORDINATED");

  const results = settled.map((result) => {
    ensure(result.status === "fulfilled", "C3_RACE_HTTP_FAILURE");

    return result.value;
  });

  ensure(
    results
      .map((r) => r.status)
      .sort((a, b) => a - b)
      .join(",") === "200,409",
    "C3_RACE_UNEXPECTED_STATUS",
  );

  const loser = results.find((r) => r.status === 409);

  ensure(
    loser?.body.error?.code === "ASSESSMENT_REVISION_CONFLICT",
    "C3_RACE_UNEXPECTED_CONFLICT",
  );

  return results;
}

async function unchanged(
  scenario: string,
  action: () => PromiseLike<HttpResult>,
  expectedStatus: number,
  expectedCode: string,
  log: Journal,
) {
  log.save("c3-before-negative-" + scenario);

  const before = await observe((client) => inventory(client));

  const response = await action();

  log.state.diagnostics ??= [];

  log.state.diagnostics.push({
    kind: "http",
    scenario,
    expected: expectedStatus,
    actual: response.status,

    domainMatches: response.body.error?.code === expectedCode,
  });

  log.save();

  ensure(
    response.status === expectedStatus &&
      response.body.error?.code === expectedCode,
    "C3_NEGATIVE_HTTP_RESULT",
  );

  const after = await observe((client) => inventory(client));

  ensure(sameInventory(before, after), "C3_NEGATIVE_CHANGED_DATABASE");

  log.save("c3-negative-verified-" + scenario);
}

async function verifyPublicationRollback(
  id: string,
  actorId: string,
  versionId: string,
  log: Journal,
) {
  log.save("c3-before-publication-rollback");

  const before = await snapshot(id);

  const beforeInventory = await observe((client) => inventory(client));

  const existingAudit = before.audits.find(
    (audit) =>
      audit.actor_user_id === actorId && audit.action === "ASSESSMENT_CREATED",
  );

  ensure(existingAudit, "C3_ROLLBACK_AUDIT_FIXTURE_MISSING");

  let reachedAudit = false;
  let duplicateRejected = false;

  ensure(transactionControl.next === undefined, "C3_INTERCEPTOR_ALREADY_ARMED");

  try {
    transactionControl.next = (realTransaction) =>
      (async (
        work: (tx: Prisma.TransactionClient) => Promise<unknown>,

        options: {
          isolationLevel: "ReadCommitted";
        },
      ) => {
        return realTransaction(async (tx) => {
          const interceptedTx = new Proxy(tx, {
            get(target, property) {
              if (property === "auditLog") {
                return new Proxy(
                  target.auditLog,

                  {
                    get(delegate, method) {
                      if (method === "create") {
                        return async (args: Prisma.AuditLogCreateArgs) => {
                          const parent =
                            await target.assessment.findUniqueOrThrow({
                              where: { id },

                              select: {
                                status: true,
                                revision: true,
                                publishedVersionId: true,
                              },
                            });

                          const version =
                            await target.assessmentVersion.findUniqueOrThrow({
                              where: {
                                id: versionId,
                              },

                              select: {
                                sealedAt: true,
                              },
                            });

                          ensure(
                            parent.status === "PUBLISHED" &&
                              parent.revision ===
                                before.assessment.revision + 1 &&
                              parent.publishedVersionId === versionId &&
                              version.sealedAt !== null,

                            "C3_ROLLBACK_WRITES_NOT_REACHED",
                          );

                          reachedAudit = true;

                          // Deliberate primary key collision.

                          return target.auditLog.create({
                            ...args,

                            data: {
                              ...args.data,

                              id: existingAudit.id,
                            },
                          });
                        };
                      }

                      return Reflect.get(delegate, method, delegate);
                    },
                  },
                );
              }

              const value = Reflect.get(target, property, target);

              return typeof value === "function" ? value.bind(target) : value;
            },
          });

          return work(interceptedTx);
        }, options);
      }) as typeof prisma.$transaction;

    await publishAssessment(id, actorId, {
      expectedRevision: before.assessment.revision,
    });
  } catch (error) {
    duplicateRejected =
      reachedAudit &&
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002";
  } finally {
    // No spy restoration or mutation of Prisma.

    transactionControl.next = undefined;
  }

  log.state.diagnostics ??= [];

  log.state.diagnostics.push({
    kind: "publication-rollback",
    reachedAudit,
    duplicateRejected,
  });

  log.save();

  ensure(
    reachedAudit && duplicateRejected,
    "C3_EXPECTED_AUDIT_FAILURE_NOT_OBSERVED",
  );

  const after = await snapshot(id);

  ensure(
    canonical(before) === canonical(after),
    "C3_PUBLICATION_ROLLBACK_CHANGED_STATE",
  );

  const afterInventory = await observe((client) => inventory(client));

  ensure(
    sameInventory(beforeInventory, afterInventory),
    "C3_PUBLICATION_ROLLBACK_CHANGED_DATABASE",
  );

  log.state.rollback = true;

  log.save("c3-publication-rollback-verified");

  // Verify that Prisma still works after the fault.

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`
      SET TRANSACTION READ ONLY
    `;

      const rows = await tx.$queryRaw<{ read_only: string }[]>`
      SELECT current_setting(
        'transaction_read_only'
      ) AS read_only
    `;

      ensure(rows[0]?.read_only === "on", "C3_POST_ROLLBACK_TRANSACTION_MODE");
    },
    {
      isolationLevel: "ReadCommitted",
    },
  );

  log.state.diagnostics.push({
    kind: "post-rollback-transaction",
    success: true,
  });

  log.save("c3-prisma-post-rollback-verified");
}

async function verifySealedVersion(versionId: string, log: Journal) {
  log.save("c3-before-sealed-version-check");

  const before = await observe((client) => inventory(client));

  let rejected = false;

  try {
    await checked(async (tx) => {
      await tx.$executeRaw`
    UPDATE assessment_versions
    SET title = 'C3 forbidden modification'
    WHERE id = ${versionId}::uuid
  `;

      throw new Error("C3_SEALED_WRITE_UNEXPECTEDLY_ALLOWED");
    });
  } catch (error) {
    const diagnostic = sqlDiagnostic(error);

    rejected = diagnostic.actual === "23514";
  }

  ensure(rejected, "C3_SEALED_VERSION_NOT_PROTECTED");

  const after = await observe((client) => inventory(client));

  ensure(sameInventory(before, after), "C3_SEALED_VERSION_CHANGED_DATABASE");

  log.save("c3-sealed-version-protected");
}

export async function publicationScenarios(
  first: Agent,
  second: Agent,
  actorId: string,
  log: Journal,
  fixtures: PublicationFixtures,
) {
  const id = log.state.owned.assessments?.[0];

  const v1 = log.state.owned.assessment_versions?.[0];

  ensure(id && v1, "C3_MISSING_INITIAL_FIXTURE");

  const basePath = `/api/v1/admin/assessments/${id}`;

  const publish = (agent: Agent, revision: number) =>
    agent
      .post(`${basePath}/publish`)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedRevision: revision,
      })
      .timeout(10000);

  const edit = (agent: Agent, body: ReturnType<typeof draftBody>) =>
    agent
      .put(`${basePath}/draft`)
      .set("Origin", "http://localhost:3000")
      .send(body)
      .timeout(10000);

  let state = await snapshot(id);

  ensure(
    state.assessment.status === "DRAFT" &&
      state.assessment.revision === 1 &&
      state.versions.length === 1 &&
      state.versions[0]?.sealed_at === null &&
      state.questions.length === 0,
    "C3_INVALID_INITIAL_STATE",
  );

  // 1. Reject empty publication.

  await unchanged(
    "empty-draft",

    () => publish(first, state.assessment.revision),

    400,
    "ASSESSMENT_PUBLICATION_INVALID",
    log,
  );

  // 2. Save valid V1.

  log.save("c3-before-save-v1");

  const initialEdit = await edit(
    first,

    draftBody("C3 — Version 1", state.assessment.revision, fixtures.v1),
  );

  ensure(initialEdit.status === 200, "C3_SAVE_V1_FAILED");

  state = await snapshot(id);

  ensure(
    state.assessment.revision === 2 &&
      state.questions.length === 2 &&
      state.options.length === 4,
    "C3_V1_PERSISTENCE_FAILED",
  );

  recordOwned(log, state);

  log.save("c3-v1-draft-verified");

  // 3. Real publication rollback.

  await verifyPublicationRollback(id, actorId, v1, log);

  // 4. Edit versus publish race.

  log.save("c3-before-edit-publish-race");

  const raceBefore = await snapshot(id);

  const raceRevision = raceBefore.assessment.revision;

  const editedTitle = "C3 — Version 1 revised";

  const race = await coordinatedRace(
    id,

    () => edit(first, draftBody(editedTitle, raceRevision, fixtures.v1)),

    () => publish(second, raceRevision),
  );

  if (race[0]?.status === 200) {
    // Editing won the race.

    state = await snapshot(id);

    const draft = state.versions.find((version) => version.id === v1);

    ensure(
      state.assessment.revision === raceRevision + 1 &&
        state.assessment.status === "DRAFT" &&
        state.assessment.published_version_id === null &&
        draft?.sealed_at === null,
      "C3_EDIT_RACE_WINNER_INVALID",
    );

    ensure(
      (
        draft.definition as {
          title: string;
        }
      ).title === editedTitle,
      "C3_EDIT_RACE_TITLE_MISMATCH",
    );

    const previousAuditIds = new Set(raceBefore.audits.map((a) => a.id));

    const newAudits = state.audits.filter(
      (audit) => !previousAuditIds.has(audit.id),
    );

    ensure(
      newAudits.length === 1 &&
        newAudits[0]?.action === "ASSESSMENT_DRAFT_UPDATED" &&
        newAudits[0]?.actor_user_id === actorId &&
        state.audits.length === raceBefore.audits.length + 1,
      "C3_EDIT_RACE_AUDIT_INVALID",
    );

    recordOwned(log, state);

    log.save("c3-edit-race-winner");

    const response = await publish(first, state.assessment.revision);

    ensure(response.status === 200, "C3_PUBLISH_V1_FAILED");

    state = await verifyPublication(id, actorId, v1, state, log);
  } else {
    // Publication won the race.

    state = await verifyPublication(id, actorId, v1, raceBefore, log);

    log.save("c3-publish-race-winner");
  }

  // 5. Verify V1 immutability.

  await verifySealedVersion(v1, log);

  const historicalV1 = canonical({
    version: state.versions.find((version) => version.id === v1),

    content: versionContent(state, v1),
  });

  // 6. Reject repeated/stale publication.

  await unchanged(
    "stale-publication",

    () => publish(first, state.assessment.revision - 1),

    409,
    "ASSESSMENT_REVISION_CONFLICT",
    log,
  );

  await unchanged(
    "no-editable-draft",

    () => publish(first, state.assessment.revision),

    409,
    "ASSESSMENT_NO_EDITABLE_DRAFT",
    log,
  );

  await unchanged(
    "edit-sealed-assessment",

    () => edit(first, draftBody("Forbidden", state.assessment.revision, [])),

    409,
    "ASSESSMENT_NO_EDITABLE_DRAFT",
    log,
  );

  // 7. Prepare synthetic V2.

  const v2 = randomUUID();

  log.state.owned.assessment_versions ??= [];

  log.state.owned.assessment_versions.push(v2);

  log.save("c3-before-create-v2-fixture");

  await checked(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM assessments
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;

    ensure(locked.length === 1, "C3_V2_PARENT_NOT_FOUND");

    await tx.assessmentVersion.create({
      data: {
        id: v2,

        assessmentId: id,

        number: 2,

        title: "C3 — Version 2",

        instructions: "",

        algorithm: "official-v1",

        passMark: "70.00",

        maxAttempts: 2,

        solutionPolicy: "NEVER",

        sealedAt: null,
      },
    });
  });

  state = await snapshot(id);

  ensure(
    state.versions.length === 2 &&
      state.assessment.published_version_id === v1 &&
      state.versions.find((version) => version.id === v2)?.sealed_at === null,
    "C3_V2_FIXTURE_INVALID",
  );

  // 8. Save V2 academic content.

  log.save("c3-before-save-v2");

  const secondEdit = await edit(
    first,

    draftBody("C3 — Version 2", state.assessment.revision, fixtures.v2),
  );

  ensure(secondEdit.status === 200, "C3_SAVE_V2_FAILED");

  state = await snapshot(id);

  ensure(
    state.questions.length === 4 && state.options.length === 8,
    "C3_V2_PERSISTENCE_FAILED",
  );

  recordOwned(log, state);

  log.save("c3-v2-draft-verified");

  // 9. Two simultaneous publications.

  const v2Before = state;

  const v2Revision = v2Before.assessment.revision;

  log.save("c3-before-double-publication-race");

  await coordinatedRace(
    id,

    () => publish(first, v2Revision),

    () => publish(second, v2Revision),
  );

  state = await verifyPublication(id, actorId, v2, v2Before, log);

  // 10. Verify sealed history.

  ensure(
    canonical({
      version: state.versions.find((version) => version.id === v1),

      content: versionContent(state, v1),
    }) === historicalV1,
    "C3_V1_HISTORY_CHANGED",
  );

  await verifySealedVersion(v2, log);

  ensure(
    state.versions.length === 2 &&
      state.versions.every((version) => version.sealed_at !== null) &&
      state.assessment.published_version_id === v2 &&
      state.questions.length === 4 &&
      state.options.length === 8,
    "C3_FINAL_PUBLICATION_STATE",
  );

  const publishedAudits = state.audits.filter(
    (audit) => audit.action === "ASSESSMENT_PUBLISHED",
  );

  ensure(publishedAudits.length === 2, "C3_FINAL_PUBLICATION_AUDIT_COUNT");

  recordOwned(log, state);

  log.state.persistence = true;
  log.state.raceVerified = true;

  log.save("c3-scenarios-verified");

  console.log({
    stage: "C3",

    publicationVerified: true,

    rollbackVerified: log.state.rollback,

    editPublishRaceVerified: true,

    doublePublicationRaceVerified: true,

    sealedHistoryVerified: true,

    sealedVersions: 2,

    questions: state.questions.length,

    options: state.options.length,

    publicationAudits: publishedAudits.length,

    finalRevision: state.assessment.revision,
  });
}
