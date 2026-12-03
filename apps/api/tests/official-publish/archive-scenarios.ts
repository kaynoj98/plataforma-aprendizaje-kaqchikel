import request from "supertest";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { prisma } from "../../src/lib/prisma.js";
import { archiveAssessment } from "../../src/modules/assessments/assessment.archive-repository.js";
import type { Journal } from "../official-draft/plan.js";
import { sameInventory } from "../official-draft/plan.js";
import { checked, observe, inventory } from "./database.js";
import {
  canonical,
  coordinatedRace,
  snapshot,
  unchanged,
} from "./scenarios.js";
import { draftBody, type PublicationFixtures } from "./fixtures.js";
import { transactionControl } from "./transaction-control.js";
import {
  c5Ensure as ensure,
  evidence,
  prepareAcademic,
  probeStart,
  academicInventory,
} from "./archive-academic.js";
import type { AcademicCredentialIdentity } from "./credential-ownership.js";

type Agent = ReturnType<typeof request.agent>;
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
const reason = "Retiro sintético C5 — ä tz’";
const origin = "http://localhost:3000";
const base = (id: string) => "/api/v1/admin/assessments/" + id;
const postArchive = (agent: Agent, id: string, revision: number) =>
  agent
    .post(base(id) + "/archive")
    .set("Origin", origin)
    .send({ expectedRevision: revision, reason: " \t" + reason + "\n " })
    .timeout(10000);

export function verifyArchived(
  before: Snapshot,
  after: Snapshot,
  actorId: string,
) {
  const old = before.assessment,
    current = after.assessment;
  ensure(
    old.status === "PUBLISHED" &&
      current.status === "ARCHIVED" &&
      current.revision === old.revision + 1 &&
      current.published_version_id === old.published_version_id,
    "C5_ARCHIVE_STATE",
  );
  const stable = (definition: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(definition).filter(
        ([k]) => !["status", "revision"].includes(k),
      ),
    );
  ensure(
    canonical(stable(old.definition)) === canonical(stable(current.definition)),
    "C5_PARENT_CHANGED",
  );
  ensure(
    canonical(before.versions) === canonical(after.versions) &&
      canonical(before.questions) === canonical(after.questions) &&
      canonical(before.options) === canonical(after.options),
    "C5_CONTENT_CHANGED",
  );
  const previous = new Set(before.audits.map((a) => a.id));
  ensure(
    canonical(after.audits.filter((a) => previous.has(a.id))) ===
      canonical(before.audits),
    "C5_OLD_AUDIT_CHANGED",
  );
  const added = after.audits.filter((a) => !previous.has(a.id));
  const audit = added[0];
  ensure(
    added.length === 1 &&
      audit?.action === "ASSESSMENT_ARCHIVED" &&
      audit.actor_user_id === actorId &&
      canonical(audit.old_values) ===
        canonical({
          status: "PUBLISHED",
          revision: old.revision,
          publishedVersionId: old.published_version_id,
        }) &&
      canonical(audit.new_values) ===
        canonical({
          status: "ARCHIVED",
          revision: current.revision,
          publishedVersionId: old.published_version_id,
          reason,
        }),
    "C5_ARCHIVE_AUDIT",
  );
}

async function own(log: Journal, ids: string[]) {
  const states = await Promise.all(ids.map((id) => snapshot(id)));
  log.state.owned.assessments = ids;
  log.state.owned.assessment_versions = states.flatMap((s) =>
    s.versions.map((v) => v.id),
  );
  log.state.owned.assessment_questions = states.flatMap((s) =>
    s.questions.map((v) => v.id),
  );
  log.state.owned.assessment_options = states.flatMap((s) =>
    s.options.map((v) => v.id),
  );
  log.state.owned.audit_logs = states.flatMap((s) => s.audits.map((v) => v.id));
  log.save("c5-owned-records-confirmed");
}
async function verifyHttpArchive(
  response: Awaited<ReturnType<typeof postArchive>>,
  after: Snapshot,
) {
  ensure(
    response.status === 200 &&
      canonical(response.body) ===
        canonical({
          success: true,
          data: {
            id: after.assessment.id,
            status: "ARCHIVED",
            revision: after.assessment.revision,
            publishedVersionId: after.assessment.published_version_id,
          },
        }) &&
      response.headers["cache-control"] === "private, no-store",
    "C5_ARCHIVE_HTTP",
  );
}

async function rollbackArchive(id: string, actorId: string, log: Journal) {
  const before = await snapshot(id);
  const beforeInventory = await observe((client) => inventory(client));
  const priorAudit = before.audits.find(
    (a) => a.action === "ASSESSMENT_CREATED" && a.actor_user_id === actorId,
  );
  ensure(
    priorAudit && transactionControl.next === undefined,
    "C5_ROLLBACK_PRECONDITION",
  );
  let reached = false,
    duplicate = false;
  log.save("c5-before-rollback");
  try {
    transactionControl.next = (original) =>
      (async (
        work: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: { isolationLevel: "ReadCommitted" },
      ) =>
        original(async (tx) => {
          const proxy = new Proxy(tx, {
            get(target, property) {
              if (property === "auditLog")
                return new Proxy(target.auditLog, {
                  get(delegate, method) {
                    if (method === "create")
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
                        ensure(
                          parent.status === "ARCHIVED" &&
                            parent.revision ===
                              before.assessment.revision + 1 &&
                            parent.publishedVersionId ===
                              before.assessment.published_version_id &&
                            args.data.action === "ASSESSMENT_ARCHIVED",
                          "C5_ROLLBACK_NOT_REACHED",
                        );
                        reached = true;
                        await target.auditLog.create({
                          ...args,
                          data: { ...args.data, id: priorAudit.id },
                        });
                        throw new Error("C5_DUPLICATE_ACCEPTED");
                      };
                    return Reflect.get(delegate, method, delegate);
                  },
                });
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          return work(proxy);
        }, options)) as typeof prisma.$transaction;
    await archiveAssessment(id, actorId, {
      expectedRevision: before.assessment.revision,
      reason,
    });
  } catch (error) {
    duplicate =
      reached &&
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002";
  } finally {
    transactionControl.next = undefined;
  }
  // Record reached/rejected even when verification fails; never raw driver details.
  log.state.diagnostics ??= [];
  log.state.diagnostics.push({
    kind: "c5-rollback-attempt",
    reachedAudit: reached,
    duplicateRejected: duplicate,
  });
  log.save();
  ensure(reached && duplicate, "C5_ROLLBACK_WRONG_FAILURE");
  ensure(
    canonical(before) === canonical(await snapshot(id)) &&
      sameInventory(
        beforeInventory,
        await observe((client) => inventory(client)),
      ),
    "C5_ROLLBACK_CHANGED_DATABASE",
  );
  evidence(log, "c5-rollback", {
    reachedAudit: true,
    duplicateRejected: true,
    databaseUnchanged: true,
  });
  await checked(async (tx) => {
    const rows = await tx.$queryRawUnsafe<{ valid: boolean }[]>(
      "SELECT true AS valid",
    );
    ensure(rows[0]?.valid === true, "C5_POST_ROLLBACK_TRANSACTION");
  });
  evidence(log, "c5-post-rollback");
}

export async function archiveScenarios(
  first: Agent,
  second: Agent,
  plan: { userId: string; courseId: string; levelId: string; unitId: string },
  log: Journal,
  fixtures: PublicationFixtures,
  academicIdentity: AcademicCredentialIdentity | null,
  onFixtureAttempt: () => void,
) {
  ensure(
    academicIdentity !== null &&
      academicIdentity.administratorId === plan.userId &&
      academicIdentity.runId === log.state.runId,

    "C5_ACADEMIC_PLAN_INVALID",
  );
  const primary = log.state.owned.assessments?.[0];
  ensure(primary, "C5_PRIMARY_MISSING");
  await unchanged(
    "c5-draft",
    () => postArchive(first, primary, 1),
    409,
    "ASSESSMENT_ARCHIVE_NOT_ALLOWED",
    log,
  );
  await unchanged(
    "c5-missing-reason",
    () =>
      first
        .post(base(primary) + "/archive")
        .set("Origin", origin)
        .send({ expectedRevision: 1 }),
    400,
    "VALIDATION_ERROR",
    log,
  );
  await unchanged(
    "c5-invalid-reason",
    () =>
      first
        .post(base(primary) + "/archive")
        .set("Origin", origin)
        .send({ expectedRevision: 1, reason: " \t " }),
    400,
    "VALIDATION_ERROR",
    log,
  );

  const created = await first
    .post("/api/v1/admin/courses/" + plan.courseId + "/assessments")
    .set("Origin", origin)
    .send({
      scope: "UNIT",
      levelId: plan.levelId,
      unitId: plan.unitId,
      title: "C5 mixed race " + log.state.runId,
      instructions: "Synthetic C5",
    })
    .timeout(10000);
  ensure(
    created.status === 201 &&
      created.body.success === true &&
      typeof created.body.data?.id === "string" &&
      /^[0-9a-f-]{36}$/i.test(created.body.data.id) &&
      created.body.data.id !== primary,
    "C5_SECONDARY_CREATE",
  );
  const secondary: string = created.body.data.id;
  const ids = [primary, secondary];
  log.state.owned.assessments = ids;
  log.save("c5-second-assessment-confirmed");
  await own(log, ids);
  const secondaryDefinition = (await snapshot(secondary)).assessment.definition;
  ensure(
    secondaryDefinition.course_id === plan.courseId &&
      secondaryDefinition.level_id === plan.levelId &&
      secondaryDefinition.unit_id === plan.unitId &&
      secondaryDefinition.author_id === plan.userId,
    "C5_SECONDARY_OWNERSHIP",
  );
  const clock = await observe((client) =>
    client.query<{ now: Date }>("SELECT clock_timestamp() AS now"),
  );
  const now = clock.rows[0]!.now.getTime();
  const bodies = [fixtures.v1.slice(0, 1), fixtures.v2.slice(0, 1)].map(
    (questions, i) => ({
      ...draftBody("C5 evaluación " + (i + 1), 1, questions),
      opensAt: new Date(now - 3600000).toISOString(),
      closesAt: new Date(now + 86400000).toISOString(),
    }),
  );
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const edit = await first
      .put(base(id) + "/draft")
      .set("Origin", origin)
      .send(bodies[i])
      .timeout(10000);
    ensure(
      edit.status === 200 && edit.body.data?.revision === 2,
      "C5_FIXTURE_EDIT",
    );
    await own(log, ids);
    const publication = await first
      .post(base(id) + "/publish")
      .set("Origin", origin)
      .send({ expectedRevision: 2 })
      .timeout(10000);
    ensure(
      publication.status === 200 && publication.body.data?.revision === 3,
      "C5_FIXTURE_PUBLISH",
    );
    await own(log, ids);
    const version = await first
      .post(base(id) + "/versions")
      .set("Origin", origin)
      .send({ expectedRevision: 3 })
      .timeout(10000);
    ensure(
      version.status === 201 && version.body.data?.revision === 4,
      "C5_FIXTURE_VERSION",
    );
    await own(log, ids);
    const state = await snapshot(id);
    ensure(
      state.versions.length === 2 &&
        state.versions.filter((v) => v.sealed_at !== null).length === 1 &&
        state.questions.length === 2 &&
        state.options.length === 4,
      "C5_FIXTURE_CONTENT_COUNT",
    );
  }
  const academic = await prepareAcademic(
    primary,
    plan.courseId,
    plan.userId,
    log,
    academicIdentity,
    onFixtureAttempt,
  );
  const academicBefore = await academicInventory();
  await probeStart(primary, plan.courseId, academic, false, log);
  await rollbackArchive(primary, plan.userId, log);

  const before = await snapshot(primary);
  log.save("c5-before-double-race");
  const raced = await coordinatedRace(
    primary,
    () => postArchive(first, primary, before.assessment.revision),
    () => postArchive(second, primary, before.assessment.revision),
  );
  const after = await snapshot(primary);
  verifyArchived(before, after, plan.userId);
  const winner = raced.find((r) => r.status === 200)!;
  ensure(
    canonical(winner.body) ===
      canonical({
        success: true,
        data: {
          id: primary,
          status: "ARCHIVED",
          revision: after.assessment.revision,
          publishedVersionId: before.assessment.published_version_id,
        },
      }),
    "C5_RACE_RESPONSE",
  );
  await own(log, ids);
  evidence(log, "c5-archive-primary", {
    reasonAudited: true,
    versionsPreserved: true,
    draftPreserved: true,
  });
  evidence(log, "c5-double-race", {
    statuses: [200, 409],
    bothWaitersObserved: true,
  });

  const mixedBefore = await snapshot(secondary);
  const editor = await first.get(base(secondary) + "/editor").timeout(10000);
  const draft = editor.body.data?.assessment?.draftVersion;
  ensure(editor.status === 200 && draft, "C5_EDITOR_FIXTURE");
  const editBody = {
    ...bodies[1],
    expectedRevision: mixedBefore.assessment.revision,
    title: "C5 edición concurrente",
    questions: draft.questions.map(
      (q: {
        id: string;
        type: string;
        position: number;
        prompt: string;
        feedback: string;
        weight: string;
        rubric: unknown;
        options: unknown[];
      }) => ({
        id: q.id,
        type: q.type,
        position: q.position,
        prompt: q.prompt,
        feedback: q.feedback,
        weight: q.weight,
        rubric: q.rubric,
        options: q.options,
      }),
    ),
  };
  log.save("c5-before-mixed-race");
  const mixed = await coordinatedRace(
    secondary,
    () => postArchive(first, secondary, mixedBefore.assessment.revision),
    () =>
      second
        .put(base(secondary) + "/draft")
        .set("Origin", origin)
        .send(editBody)
        .timeout(10000),
  );
  const mixedAfter = await snapshot(secondary);
  const editWon = mixed[1]?.status === 200;
  if (editWon) {
    ensure(
      mixedAfter.assessment.status === "PUBLISHED" &&
        mixedAfter.assessment.revision ===
          mixedBefore.assessment.revision + 1 &&
        mixedAfter.assessment.published_version_id ===
          mixedBefore.assessment.published_version_id,
      "C5_EDIT_WINNER_STATE",
    );
    ensure(
      canonical({
        ...mixedAfter.assessment.definition,
        revision: mixedBefore.assessment.revision,
      }) === canonical(mixedBefore.assessment.definition),
      "C5_EDIT_WINNER_PARENT_CHANGED",
    );
    const sealed = mixedBefore.versions.find((v) => v.sealed_at !== null)!;
    ensure(
      canonical(mixedAfter.versions.find((v) => v.id === sealed.id)) ===
        canonical(sealed) &&
        canonical(mixedAfter.questions) === canonical(mixedBefore.questions) &&
        canonical(mixedAfter.options) === canonical(mixedBefore.options),
      "C5_MIXED_SEALED_CHANGED",
    );
    const editedDraft = mixedAfter.versions.find((v) => v.sealed_at === null);
    ensure(
      editedDraft &&
        (editedDraft.definition as Record<string, unknown>).title ===
          editBody.title,
      "C5_MIXED_DRAFT_CONTENT",
    );
    ensure(
      canonical(
        mixedAfter.audits.filter((a) =>
          mixedBefore.audits.some((b) => b.id === a.id),
        ),
      ) === canonical(mixedBefore.audits),
      "C5_MIXED_OLD_AUDIT_CHANGED",
    );
    const editorAudit = mixedAfter.audits.filter(
      (a) => !mixedBefore.audits.some((b) => b.id === a.id),
    );
    ensure(
      editorAudit.length === 1 &&
        editorAudit[0]?.action === "ASSESSMENT_DRAFT_UPDATED" &&
        editorAudit[0].actor_user_id === plan.userId,
      "C5_MIXED_EDIT_AUDIT",
    );
    await own(log, ids);
    const response = await postArchive(
      first,
      secondary,
      mixedAfter.assessment.revision,
    );
    const final = await snapshot(secondary);
    verifyArchived(mixedAfter, final, plan.userId);
    await verifyHttpArchive(response, final);
  } else {
    verifyArchived(mixedBefore, mixedAfter, plan.userId);
  }
  await own(log, ids);
  evidence(log, "c5-mixed-race", {
    editWon,
    bothWaitersObserved: true,
    statuses: mixed.map((r) => r.status),
  });
  evidence(log, "c5-archive-secondary", {
    reasonAudited: true,
    versionsPreserved: true,
    draftPreserved: true,
  });
  await unchanged(
    "c5-stale",
    () => postArchive(first, primary, before.assessment.revision),
    409,
    "ASSESSMENT_REVISION_CONFLICT",
    log,
  );
  await unchanged(
    "c5-already-archived",
    () => postArchive(first, primary, after.assessment.revision),
    409,
    "ASSESSMENT_ARCHIVE_NOT_ALLOWED",
    log,
  );
  for (const id of ids) {
    const state = await snapshot(id);
    const revision = state.assessment.revision;
    await unchanged(
      "c5-edit-archived",
      () =>
        first
          .put(base(id) + "/draft")
          .set("Origin", origin)
          .send({ ...editBody, expectedRevision: revision }),
      409,
      "ASSESSMENT_NOT_EDITABLE",
      log,
    );
    await unchanged(
      "c5-publish-archived",
      () =>
        first
          .post(base(id) + "/publish")
          .set("Origin", origin)
          .send({ expectedRevision: revision }),
      409,
      "ASSESSMENT_NOT_EDITABLE",
      log,
    );
    await unchanged(
      "c5-version-archived",
      () =>
        first
          .post(base(id) + "/versions")
          .set("Origin", origin)
          .send({ expectedRevision: revision }),
      409,
      "ASSESSMENT_VERSION_NOT_ALLOWED",
      log,
    );
    const detail = await first.get(base(id)).timeout(10000);
    const data = detail.body.data?.assessment;
    ensure(
      detail.status === 200 &&
        data?.status === "ARCHIVED" &&
        data.publishedVersion?.id === state.assessment.published_version_id &&
        data.publishedVersions?.length === 1 &&
        data.draftVersion?.sealedAt === null &&
        state.versions.some(
          (v) => v.id === data.draftVersion.id && v.sealed_at === null,
        ),
      "C5_DETAIL_CONTRACT",
    );
  }
  const list = await first
    .get(
      "/api/v1/admin/courses/" + plan.courseId + "/assessments?status=ARCHIVED",
    )
    .timeout(10000);
  ensure(
    list.status === 200 &&
      list.body.data?.length === 2 &&
      list.body.data.every(
        (a: { id: string; status: string }) =>
          ids.includes(a.id) && a.status === "ARCHIVED",
      ),
    "C5_LIST_CONTRACT",
  );
  evidence(log, "c5-read-contracts");
  evidence(log, "c5-negatives");
  await probeStart(primary, plan.courseId, academic, true, log);
  ensure(
    sameInventory(academicBefore, await academicInventory()),
    "C5_ACADEMIC_CHANGED",
  );
  evidence(log, "c5-academic-preserved", {
    open: true,
    submitted: true,
    responses: true,
    receipts: true,
    results: true,
    reviews: true,
    lessonProgressFixture: false,
  });
  log.state.rollback = true;
  log.state.persistence = true;
  log.state.raceVerified = true;
  log.save("c5-scenarios-verified");
}
