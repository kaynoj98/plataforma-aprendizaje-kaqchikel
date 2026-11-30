import argon2 from "argon2";
import { performance } from "node:perf_hooks";
import { generateSecureToken, hashToken } from "../../src/utils/token.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import type { Journal } from "../official-draft/plan.js";
import { checked, observe } from "./database.js";
import { ensure } from "./execution.js";
import { validateFixtures, type Fixtures } from "./fixtures.js";

async function clock(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ now: Date }[]>`SELECT date_trunc('milliseconds',clock_timestamp()) AS now`;
  ensure(rows[0]?.now instanceof Date, "D1_FIXTURE_CLOCK");
  return rows[0]!.now;
}
export async function prepare(f: Fixtures, log: Journal): Promise<Map<string, string>> {
  validateFixtures(f);
  const tokens = new Map(f.sessions.map(s => [s.label, generateSecureToken()]));
  const passwordHash = await argon2.hash(generateSecureToken(), { type: argon2.argon2id });
  log.save("d1-preparing-fixtures");
  await checked(async tx => {
    const now = await clock(tx);
    for (const u of f.users) await tx.user.create({ data: {
      id: u.id, email: u.email, firstName: "Synthetic D1", lastName: f.runId,
      role: u.role, profileType: u.profileType, status: u.status, passwordHash,
      emailVerifiedAt: u.status === "PENDING" ? null : now,
      disabledAt: u.status === "DISABLED" ? now : null,
    }, select: { id: true } });
    for (const s of f.sessions) await tx.session.create({ data: {
      id: s.id, userId: s.userId, tokenHash: hashToken(tokens.get(s.label)!),
      userAgent: "official-d1:" + f.runId,
      expiresAt: new Date(now.getTime() + (s.label === "expired" ? -3600000 : 86400000)),
      revokedAt: s.label === "revoked" ? now : null,
    }, select: { id: true } });
    for (const [i, id] of f.courses.entries()) await tx.course.create({ data: {
      id, title: "D1 synthetic " + i, slug: "official-d1-" + f.runId + "-" + i,
      description: "Fixtures sintéticas D1 retenidas para revisión.",
      status: "PUBLISHED", createdById: f.users[0]!.id,
    }, select: { id: true } });
    for (const [i, l] of f.levels.entries()) await tx.courseLevel.create({ data: {
      ...l, title: "D1 level " + i, position: i, status: i === 1 ? "DRAFT" : "PUBLISHED",
    }, select: { id: true } });
    for (const [i, u] of f.units.entries()) await tx.courseUnit.create({ data: {
      ...u, title: "D1 unit " + i, position: i, status: "PUBLISHED", deletedAt: i === 2 ? now : null,
    }, select: { id: true } });
    for (const e of f.enrollments) await tx.enrollment.create({ data: e, select: { id: true } });
    // The short-lived version is prepared LAST, using a fresh database clock.
    const ordered = [...f.assessments.filter(a => a.label !== "expired"), f.assessments.find(a => a.label === "expired")!];
    for (const a of ordered) {
      await tx.assessment.create({ data: {
        id: a.id, courseId: a.courseId, levelId: a.levelId, unitId: a.unitId,
        scope: "UNIT", status: "DRAFT", retention: "HIGHEST", authorId: f.users[0]!.id,
        createdAt: now, // Equal timestamps deliberately exercise the UUID tie breaker.
      }, select: { id: true } });
      for (const v of a.versions) {
        const versionNow = await clock(tx);
        const opensAt = new Date(versionNow.getTime() + (a.label === "future" ? 86400000 : -86400000));
        const closesAt = new Date(versionNow.getTime() + (a.label === "expired" ? 15000 :
          a.label === "closed" ? -3600000 : 172800000));
        await tx.assessmentVersion.create({ data: {
          id: v.id, assessmentId: a.id, number: v.number, title: "D1 " + a.label + " V" + v.number,
          instructions: "Instrucciones sintéticas — ä tz’", algorithm: "official-v1",
          passMark: "70", maxAttempts: a.label === "exhausted" ? 1 : 2,
          opensAt, closesAt, solutionPolicy: "NEVER",
        }, select: { id: true } });
        await tx.assessmentQuestion.create({ data: {
          id: v.questionId, versionId: v.id, position: 0, type: "MULTIPLE_CHOICE", weight: "1",
          prompt: "D1_PRIVATE_QUESTION", feedback: "D1_PRIVATE_FEEDBACK",
          rubric: { correctOptionKey: v.options[0]! },
        }, select: { id: true } });
        await tx.assessmentOption.createMany({ data: v.options.map((id, position) => ({
          id, questionId: v.questionId, position, label: "D1_PRIVATE_OPTION_" + position,
        })) });
        if (a.label === "draft") continue;
        await tx.assessmentVersion.update({ where: { id: v.id }, data: { sealedAt: versionNow }, select: { id: true } });
        await tx.assessment.update({ where: { id: a.id },
          data: { status: "PUBLISHED", publishedVersionId: v.id, revision: { increment: 1 } }, select: { id: true } });
        const attempt = f.attempts.find(t => t.assessmentId === a.id && t.versionId === v.id);
        if (!attempt) continue;
        await tx.assessmentAttempt.create({ data: {
          id: attempt.id, assessmentId: a.id, versionId: v.id, enrollmentId: attempt.enrollmentId,
          courseId: a.courseId, number: 1, requestId: attempt.requestId,
        }, select: { id: true } });
        if (attempt.label === "expired") continue;
        const payload = { optionKey: v.options[0]! };
        await tx.assessmentResponse.create({ data: {
          attemptId: attempt.id, versionId: v.id, questionId: v.questionId, payload,
        } });
        if (attempt.label !== "exhausted") continue;
        await tx.assessmentSubmission.create({ data: {
          attemptId: attempt.id, versionId: v.id, requestId: f.receiptRequest,
          requestHash: hashToken(JSON.stringify(payload)), earned: "1", possible: "1",
          originalScore: "100", passMark: "70", passed: true, algorithm: "official-v1", retention: "HIGHEST",
        }, select: { attemptId: true } });
        await tx.assessmentItemResult.create({ data: {
          attemptId: attempt.id, versionId: v.id, questionId: v.questionId, finalAnswer: payload, earned: "1", possible: "1",
        } });
        await tx.assessmentAttempt.update({ where: { id: attempt.id }, data: { state: "SUBMITTED", revision: 2 }, select: { id: true } });
        await tx.assessmentGradeReview.create({ data: {
          id: f.reviewId, attemptId: attempt.id, number: 1, requestId: f.reviewRequest,
          authorId: f.users[0]!.id, reason: "Rectificación sintética D1",
          previousScore: "100", revisedScore: "90", previousPassed: true, revisedPassed: true,
        }, select: { id: true } });
      }
      if (["historical", "archived", "expired"].includes(a.label)) {
        await tx.assessment.update({ where: { id: a.id },
          data: { status: "ARCHIVED", revision: { increment: 1 } }, select: { id: true } });
      }
    }
  });
  log.save("d1-fixtures-committed");
  await waitForExpired(f, log);
  return tokens;
}

export async function waitUntilExpired(
  read: () => Promise<{ expired: boolean; remaining: number; valid: boolean }>,
  monotonic = () => performance.now(),
  pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  const deadline = monotonic() + 30000;
  for (let i = 0; i < 120 && monotonic() < deadline; i++) {
    const state = await read();
    ensure(state.valid && Number.isFinite(state.remaining), "D1_EXPIRY_SOURCE_INVALID");
    if (state.expired) return;
    ensure(state.remaining > 0 && state.remaining <= 15000, "D1_EXPIRY_OUTSIDE_BOUND");
    await pause(Math.min(250, Math.max(1, Math.ceil(state.remaining))));
  }
  throw new Error("D1_EXPIRY_DEADLINE");
}
async function waitForExpired(f: Fixtures, log: Journal) {
  const a = f.attempts.find(t => t.label === "expired")!;
  log.save("d1-awaiting-database-expiry");
  await waitUntilExpired(() => observe(async client => {
    const result = await client.query<{ expired: boolean; remaining: number; valid: boolean }>(
      `WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
       SELECT clock.now>=expires_at AS expired,
       (extract(epoch FROM (expires_at-clock.now))*1000)::float8 AS remaining,
       state='OPEN' AND revision=1 AND started_at<expires_at
       AND expires_at-started_at<=interval '15 seconds'
       AND version_id=$2::uuid AND enrollment_id=$3::uuid AS valid
       FROM assessment_attempts CROSS JOIN clock WHERE id=$1::uuid`, [a.id, a.versionId, a.enrollmentId]);
    ensure(result.rows.length === 1, "D1_EXPIRY_ATTEMPT_MISSING");
    return result.rows[0]!;
  }));
  log.save("d1-expiry-confirmed");
}
