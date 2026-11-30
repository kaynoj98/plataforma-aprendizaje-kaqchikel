import { randomBytes, randomUUID } from "node:crypto";
import argon2 from "argon2";
import type { Journal } from "../official-draft/plan.js";
import { sameInventory } from "../official-draft/plan.js";
import { checked, inventory, observe } from "./database.js";
import { isArchivedStartRejection } from "./archive-evidence.js";

export function c5Ensure(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
export function evidence(log: Journal, kind: string, details: Record<string, unknown> = {}) {
  log.state.diagnostics ??= [];
  log.state.diagnostics.push({ kind, ...details, ok: true });
  log.save(kind + "-verified");
}
export type AcademicFixture = {
  students: string[]; enrollments: string[]; historyId: string; openId: string;
  probeId: string; probeRequest: string; versionId: string;
};

export async function academicInventory() {
  return observe(async client => {
    const all = await inventory(client);
    return Object.fromEntries(["assessment_attempts", "assessment_responses", "assessment_submissions",
      "assessment_item_results", "assessment_grade_reviews", "lesson_progress"].map(t => [t, all[t]!]));
  });
}

export async function prepareAcademic(
  assessmentId: string, courseId: string, actorId: string, log: Journal,
): Promise<AcademicFixture> {
  const students = [randomUUID(), randomUUID()];
  const enrollments = [randomUUID(), randomUUID()];
  const historyId = randomUUID(), openId = randomUUID(), reviewId = randomUUID();
  const source = await observe(async client => {
    const rows = await client.query<{ version: string; question: string; option: string }>(
      "SELECT a.published_version_id AS version, q.id AS question, q.rubric->>'correctOptionKey' AS option " +
      "FROM assessments a JOIN assessment_questions q ON q.version_id=a.published_version_id " +
      "WHERE a.id=$1::uuid AND q.weight=1 AND q.type='MULTIPLE_CHOICE'", [assessmentId]);
    c5Ensure(rows.rows.length === 1, "C5_ACADEMIC_SOURCE");
    return rows.rows[0]!;
  });
  const planned = {
    users: students, enrollments, assessment_attempts: [historyId, openId],
    assessment_responses: [historyId + ":" + source.question, openId + ":" + source.question],
    assessment_submissions: [historyId], assessment_item_results: [historyId + ":" + source.question],
    assessment_grade_reviews: [reviewId],
  };
  await observe(async client => {
    c5Ensure(sameInventory(await inventory(client), await inventory(client, planned)), "C5_ACADEMIC_UUID_COLLISION");
  });
  for (const [table, keys] of Object.entries(planned))
    log.state.owned[table] = [...(log.state.owned[table] ?? []), ...keys];
  const fixture: AcademicFixture = {
    students, enrollments, historyId, openId, versionId: source.version,
    probeId: randomUUID(), probeRequest: randomUUID(),
  };
  // Record planned identities BEFORE the transaction; a failure requires reconciliation.
  log.state.diagnostics ??= [];
  log.state.diagnostics.push({ kind: "c5-academic-plan", ...fixture, questionId: source.question, reviewId });
  log.save("c5-before-academic-fixtures");
  const passwordHash = await argon2.hash(randomBytes(48).toString("hex"), { type: argon2.argon2id });
  await checked(async tx => {
    for (let i = 0; i < students.length; i++) {
      await tx.user.create({ data: {
        id: students[i]!, firstName: "Synthetic C5", lastName: log.state.runId,
        email: "official-c5-" + log.state.runId + "-" + students[i] + "@example.invalid",
        passwordHash, role: "USER", profileType: "STUDENT", status: "ACTIVE", emailVerifiedAt: new Date(),
      }, select: { id: true } });
      await tx.enrollment.create({ data: { id: enrollments[i]!, userId: students[i]!, courseId }, select: { id: true } });
    }
    const attempt = { assessmentId, versionId: source.version, courseId, enrollmentId: enrollments[0]! };
    await tx.assessmentAttempt.create({ data: { ...attempt, id: historyId, number: 1, requestId: randomUUID() } });
    const payload = { optionKey: source.option };
    await tx.assessmentResponse.create({ data: { attemptId: historyId, questionId: source.question, versionId: source.version, payload } });
    await tx.assessmentSubmission.create({ data: {
      attemptId: historyId, versionId: source.version, requestId: randomUUID(), requestHash: "0".repeat(64),
      earned: "1", possible: "1", originalScore: "100", passMark: "70", passed: true,
      algorithm: "official-v1", retention: "HIGHEST",
    } });
    await tx.assessmentItemResult.create({ data: {
      attemptId: historyId, versionId: source.version, questionId: source.question,
      finalAnswer: payload, earned: "1", possible: "1",
    } });
    await tx.assessmentAttempt.update({ where: { id: historyId }, data: { state: "SUBMITTED", revision: 2 } });
    await tx.assessmentGradeReview.create({ data: {
      id: reviewId, attemptId: historyId, number: 1, requestId: randomUUID(), authorId: actorId,
      reason: "Rectificación sintética C5", previousScore: "100", revisedScore: "90",
      previousPassed: true, revisedPassed: true,
    } });
    await tx.assessmentAttempt.create({ data: { ...attempt, id: openId, number: 2, requestId: randomUUID() } });
    await tx.assessmentResponse.create({ data: { attemptId: openId, questionId: source.question, versionId: source.version, payload } });
  });
  await observe(async client => {
    const result = await client.query<{ valid: boolean }>(
      "SELECT (SELECT count(*)=2 FROM assessment_attempts WHERE id=ANY($1::uuid[]) AND version_id=$2::uuid) " +
      "AND EXISTS(SELECT 1 FROM assessment_attempts WHERE id=$3::uuid AND state='OPEN' AND revision=1 AND expires_at>clock_timestamp()) " +
      "AND EXISTS(SELECT 1 FROM assessment_attempts a JOIN assessment_submissions s ON s.attempt_id=a.id " +
      "WHERE a.id=$4::uuid AND a.state='SUBMITTED' AND a.revision=2 AND s.original_score=100) " +
      "AND EXISTS(SELECT 1 FROM assessment_grade_reviews WHERE id=$5::uuid AND revised_score=90) AS valid",
      [[historyId, openId], source.version, openId, historyId, reviewId]);
    c5Ensure(result.rows[0]?.valid === true, "C5_ACADEMIC_PERSISTENCE");
  });
  log.save("c5-academic-fixtures-confirmed");
  return fixture;
}

export async function probeStart(
  assessmentId: string, courseId: string, fixture: AcademicFixture, archived: boolean, log: Journal,
) {
  const before = await observe(client => inventory(client));
  const rollback = new Error("C5_POSITIVE_PROBE_ROLLBACK");
  let positive = false, rejected = false;
  try {
    await checked(async tx => {
      // Identical candidate before/after archival; independent enrollment has no attempts.
      await tx.$executeRawUnsafe(
        "INSERT INTO assessment_attempts(id,assessment_id,version_id,enrollment_id,course_id,number,request_id) " +
        "VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,$6::uuid)",
        fixture.probeId, assessmentId, fixture.versionId, fixture.enrollments[1]!, courseId, fixture.probeRequest);
      await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
      positive = true;
      throw rollback; // Never commit a probe, even if unexpected SQL accepts it.
    });
  } catch (error) {
    if (archived) rejected = isArchivedStartRejection(error);
    else c5Ensure(error === rollback && positive, "C5_POSITIVE_START_FAILED");
  }
  c5Ensure(archived ? rejected && !positive : positive, "C5_ARCHIVED_START_WRONG_REJECTION");
  c5Ensure(sameInventory(before, await observe(client => inventory(client))), "C5_PROBE_CHANGED_DATABASE");
  evidence(log, archived ? "c5-start-rejected" : "c5-start-positive",
    archived ? { sqlstate: "23514", expectedMessage: true, databaseUnchanged: true } : { rolledBack: true });
}

export async function disableAcademicUsers(log: Journal) {
  const ids = (log.state.owned.users ?? []).slice(1);
  const disabledHash = await argon2.hash(randomBytes(48).toString("hex"), { type: argon2.argon2id });
  await checked(async tx => {
    for (const id of ids) {
      const user = await tx.user.findUnique({ where: { id }, select: { email: true, lastName: true } });
      if (!user) continue; // Planned fixture may have rolled back; final evidence/counts still fail closed.
      c5Ensure(user.email === "official-c5-" + log.state.runId + "-" + id + "@example.invalid" &&
        user.lastName === log.state.runId, "C5_FINALIZATION_OWNERSHIP");
      const sessions = await tx.session.findMany({ where: { userId: id }, select: { id: true } });
      c5Ensure(sessions.length === 0, "C5_UNEXPECTED_STUDENT_SESSION");
      await tx.user.update({ where: { id }, data: { status: "DISABLED", disabledAt: new Date(), passwordHash: disabledHash }, select: { id: true } });
    }
  });
  await observe(async client => {
    const result = await client.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM users u WHERE id=ANY($1::uuid[]) " +
      "AND status='DISABLED' AND disabled_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id)", [ids]);
    c5Ensure(ids.length === 2 && result.rows[0]?.count === 2, "C5_STUDENTS_NOT_DISABLED");
  });
  evidence(log, "c5-students-disabled");
}
