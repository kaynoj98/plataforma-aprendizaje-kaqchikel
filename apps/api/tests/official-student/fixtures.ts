import { randomUUID } from "node:crypto";
import type { AccountStatus, ProfileType, Role } from "../../src/generated/prisma/client.js";
import type { StudentRunPlan } from "./execution.js";
import type { Owned } from "../official-draft/plan.js";

export const cases = ["available", "future", "closed", "exhausted", "historical",
  "archived", "expired", "draft", "hiddenLevel", "deletedUnit", "foreign"] as const;
export type Case = typeof cases[number];
export const counts: Record<string, number> = {
  users: 8, sessions: 10, courses: 2, course_levels: 3, course_units: 4,
  enrollments: 4, assessments: 11, assessment_versions: 12,
  assessment_questions: 12, assessment_options: 24, assessment_attempts: 3,
  assessment_responses: 2, assessment_submissions: 1, assessment_item_results: 1,
  assessment_grade_reviews: 1,
};
export function makeFixtures(plan: StudentRunPlan) {
  const users = (["admin", "student", "teacher", "other", "outsider", "pending", "blocked", "disabled"] as const)
    .map((label, i) => ({
      id: i === 0 ? plan.userId : randomUUID(), label,
      email: `official-d1-${plan.runId}-${label}@example.invalid`,
      role: (i === 0 ? "ADMIN" : "USER") as Role,
      profileType: (i === 0 || i === 3 ? "OTHER" : i === 2 ? "TEACHER" : "STUDENT") as ProfileType,
      status: (i < 5 ? "ACTIVE" : i === 5 ? "PENDING" : i === 6 ? "BLOCKED" : "DISABLED") as AccountStatus,
    }));
  const sessions = [...users.map(u => ({ id: randomUUID(), label: u.label as string, userId: u.id })),
    ...["expired", "revoked"].map(label => ({ id: randomUUID(), label, userId: users[1]!.id }))];
  const courses = [plan.courseId, randomUUID()];
  const levels = [{ id: plan.levelId, courseId: courses[0]! },
    { id: randomUUID(), courseId: courses[0]! }, { id: randomUUID(), courseId: courses[1]! }];
  const units = [{ id: plan.unitId, levelId: levels[0]!.id },
    { id: randomUUID(), levelId: levels[1]!.id },
    { id: randomUUID(), levelId: levels[0]!.id }, { id: randomUUID(), levelId: levels[2]!.id }];
  const enrollments = [1, 2, 3, 4].map((n, i) => ({
    id: randomUUID(), userId: users[n]!.id, courseId: courses[i === 3 ? 1 : 0]!,
  }));
  const assessments = cases.map(label => {
    const foreign = label === "foreign";
    const level = levels[foreign ? 2 : label === "hiddenLevel" ? 1 : 0]!;
    const unit = units[foreign ? 3 : label === "hiddenLevel" ? 1 : label === "deletedUnit" ? 2 : 0]!;
    const id = randomUUID();
    return { id, label, courseId: level.courseId, levelId: level.id, unitId: unit.id,
      versions: Array.from({ length: label === "historical" ? 2 : 1 }, (_, i) => ({
        id: randomUUID(), assessmentId: id, number: i + 1,
        questionId: randomUUID(), options: [randomUUID(), randomUUID()],
      })) };
  });
  const attempts = (["exhausted", "historical", "expired"] as const).map(label => {
    const a = assessments.find(a => a.label === label)!;
    return { id: randomUUID(), requestId: randomUUID(), label, assessmentId: a.id,
      versionId: a.versions[0]!.id, questionId: a.versions[0]!.questionId,
      enrollmentId: enrollments[0]!.id, courseId: a.courseId };
  });
  const submitted = attempts[0]!;
  const receiptRequest = randomUUID(), reviewId = randomUUID(), reviewRequest = randomUUID();
  const owned: Owned = {
    users: users.map(u => u.id), sessions: sessions.map(s => s.id), courses,
    course_levels: levels.map(l => l.id), course_units: units.map(u => u.id),
    enrollments: enrollments.map(e => e.id), assessments: assessments.map(a => a.id),
    assessment_versions: assessments.flatMap(a => a.versions.map(v => v.id)),
    assessment_questions: assessments.flatMap(a => a.versions.map(v => v.questionId)),
    assessment_options: assessments.flatMap(a => a.versions.flatMap(v => v.options)),
    assessment_attempts: attempts.map(a => a.id),
    assessment_responses: attempts.slice(0, 2).map(a => a.id + ":" + a.questionId),
    assessment_submissions: [submitted.id], assessment_item_results: [submitted.id + ":" + submitted.questionId],
    assessment_grade_reviews: [reviewId],
  };
  const fixture = { runId: plan.runId, users, sessions, courses, levels, units, enrollments,
    assessments, attempts, receiptRequest, reviewId, reviewRequest, owned };
  validateFixtures(fixture);
  return fixture;
}
export type Fixtures = ReturnType<typeof makeFixtures>;
const check = (value: unknown) => { if (!value) throw new Error("D1_INVALID_FIXTURE_PLAN"); };
export function validateFixtures(f: Fixtures) {
  const reconstructed: Owned = {
    users: f.users.map(u => u.id), sessions: f.sessions.map(s => s.id), courses: f.courses,
    course_levels: f.levels.map(l => l.id), course_units: f.units.map(u => u.id),
    enrollments: f.enrollments.map(e => e.id), assessments: f.assessments.map(a => a.id),
    assessment_versions: f.assessments.flatMap(a => a.versions.map(v => v.id)),
    assessment_questions: f.assessments.flatMap(a => a.versions.map(v => v.questionId)),
    assessment_options: f.assessments.flatMap(a => a.versions.flatMap(v => v.options)),
    assessment_attempts: f.attempts.map(a => a.id),
    assessment_responses: f.attempts.slice(0, 2).map(a => a.id + ":" + a.questionId),
    assessment_submissions: [f.attempts[0]!.id],
    assessment_item_results: [f.attempts[0]!.id + ":" + f.attempts[0]!.questionId],
    assessment_grade_reviews: [f.reviewId],
  };
  check(JSON.stringify(reconstructed) === JSON.stringify(f.owned));
  check(Object.keys(f.owned).length === Object.keys(counts).length);
  for (const [table, count] of Object.entries(counts)) check(f.owned[table]?.length === count);
  const primaryIds = Object.entries(f.owned).filter(([t]) => !["assessment_responses",
    "assessment_submissions", "assessment_item_results"].includes(t)).flatMap(([, ids]) => ids);
  const ids = [...primaryIds, ...f.attempts.map(a => a.requestId), f.receiptRequest, f.reviewRequest];
  check(new Set(ids).size === ids.length);
  check(ids.every(id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)));
  check(f.assessments.map(a => a.label).join() === cases.join());
  for (const s of f.sessions) check(f.users.some(u => u.id === s.userId));
  for (const l of f.levels) check(f.courses.includes(l.courseId));
  for (const u of f.units) check(f.levels.some(l => l.id === u.levelId));
  for (const e of f.enrollments) check(f.users.some(u => u.id === e.userId && u.role === "USER" && u.status === "ACTIVE") && f.courses.includes(e.courseId));
  for (const a of f.assessments) {
    check(f.levels.some(l => l.id === a.levelId && l.courseId === a.courseId));
    check(f.units.some(u => u.id === a.unitId && u.levelId === a.levelId));
    check(a.versions.length === (a.label === "historical" ? 2 : 1));
    a.versions.forEach((v, i) => check(v.assessmentId === a.id && v.number === i + 1 && v.options.length === 2));
  }
  f.attempts.forEach((a, i) => {
    check(a.label === ["exhausted", "historical", "expired"][i]);
    check(f.enrollments.some(e => e.id === a.enrollmentId && e.courseId === a.courseId && e.userId === f.users[1]!.id));
    check(f.assessments.some(parent => parent.id === a.assessmentId && parent.label === a.label &&
      parent.courseId === a.courseId && parent.versions[0]!.id === a.versionId && parent.versions[0]!.questionId === a.questionId));
  });
}
