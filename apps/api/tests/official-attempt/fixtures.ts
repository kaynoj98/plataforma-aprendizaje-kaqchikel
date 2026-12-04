import { randomUUID } from "node:crypto";

import type { makePlan, Owned } from "../official-draft/plan.js";

export const cases = [
  "basic",
  "sameRequestRace",
  "differentRequestRace",
  "expiration",
  "rollback",
] as const;

export type AttemptCase = (typeof cases)[number];

type RunPlan = ReturnType<typeof makePlan>;

export function makeFixtures(plan: RunPlan) {
  const administrator = {
    id: plan.userId,
    email: `official-d2-${plan.runId}-admin@example.invalid`,
    role: "ADMIN",
    profileType: "OTHER",
  } as const;

  const student = {
    id: randomUUID(),
    email: `official-d2-${plan.runId}-student@example.invalid`,
    role: "USER",
    profileType: "STUDENT",
  } as const;

  const secondStudent = {
    id: randomUUID(),
    email: `official-d2-${plan.runId}-second@example.invalid`,
    role: "USER",
    profileType: "STUDENT",
  } as const;

  const users = [administrator, student, secondStudent] as const;

  const sessions = [
    {
      id: randomUUID(),
      userId: student.id,
    },
    {
      id: randomUUID(),
      userId: secondStudent.id,
    },
  ];

  const enrollments = [
    {
      id: randomUUID(),
      userId: student.id,
      courseId: plan.courseId,
    },
    {
      id: randomUUID(),
      userId: secondStudent.id,
      courseId: plan.courseId,
    },
  ];

  const assessments = cases.map((label, index) => ({
    label,

    id: randomUUID(),

    unitId: index === 0 ? plan.unitId : randomUUID(),

    versionId: randomUUID(),

    questionId: randomUUID(),

    optionIds: [randomUUID(), randomUUID()] as const,

    position: index,

    requestIds: Array.from(
      {
        length: label === "sameRequestRace" || label === "rollback" ? 1 : 2,
      },
      () => randomUUID(),
    ),
  }));

  const owned: Owned = {
    users: users.map((user) => user.id),

    sessions: sessions.map((session) => session.id),

    courses: [plan.courseId],

    course_levels: [plan.levelId],

    course_units: assessments.map((assessment) => assessment.unitId),

    enrollments: enrollments.map((enrollment) => enrollment.id),

    assessments: assessments.map((assessment) => assessment.id),

    assessment_versions: assessments.map((assessment) => assessment.versionId),

    assessment_questions: assessments.map(
      (assessment) => assessment.questionId,
    ),

    assessment_options: assessments.flatMap(
      (assessment) => assessment.optionIds,
    ),
  };

  return {
    runId: plan.runId,

    courseId: plan.courseId,

    levelId: plan.levelId,

    administrator,
    student,
    secondStudent,

    users,
    sessions,
    enrollments,
    assessments,
    owned,
  };
}

export type Fixtures = ReturnType<typeof makeFixtures>;
