import type { Prisma } from "../../generated/prisma/client.js";

import type {
  StudentAssessmentDto,
  StudentAssessmentVersionDto,
  StudentResumableAttemptDto,
} from "./assessment.student-dto.js";

import { evaluateAssessmentAvailability } from "./assessment.student-availability.js";

export const studentVersionSelect = {
  id: true,
  assessmentId: true,
  number: true,
  title: true,
  instructions: true,
  passMark: true,
  maxAttempts: true,
  opensAt: true,
  closesAt: true,
  solutionPolicy: true,
  releaseAt: true,
  sealedAt: true,
} as const satisfies Prisma.AssessmentVersionSelect;

export function studentAssessmentSelect(enrollmentId: string) {
  return {
    id: true,
    courseId: true,
    levelId: true,
    unitId: true,
    scope: true,
    status: true,
    retention: true,
    publishedVersionId: true,

    publishedVersion: {
      select: studentVersionSelect,
    },

    attempts: {
      where: {
        enrollmentId,
        state: "OPEN",
      },
      take: 2,
      select: {
        id: true,
        number: true,
        versionId: true,
        revision: true,
        startedAt: true,
        expiresAt: true,

        version: {
          select: studentVersionSelect,
        },
      },
    },

    _count: {
      select: {
        attempts: {
          where: {
            enrollmentId,
          },
        },
      },
    },
  } as const satisfies Prisma.AssessmentSelect;
}

type StudentVersionRow = Prisma.AssessmentVersionGetPayload<{
  select: typeof studentVersionSelect;
}>;

export type StudentAssessmentRow = Prisma.AssessmentGetPayload<{
  select: ReturnType<typeof studentAssessmentSelect>;
}>;

function toVersionDto(version: StudentVersionRow): StudentAssessmentVersionDto {
  return {
    id: version.id,
    number: version.number,
    title: version.title,
    instructions: version.instructions,
    passMark: version.passMark.toFixed(2),
    maxAttempts: version.maxAttempts,
    opensAt: version.opensAt?.toISOString() ?? null,
    closesAt: version.closesAt?.toISOString() ?? null,
    solutionPolicy: version.solutionPolicy,
    releaseAt: version.releaseAt?.toISOString() ?? null,
  };
}

export function toStudentAssessmentDto(
  row: StudentAssessmentRow,
  serverNow: Date,
): StudentAssessmentDto | null {
  // Visibilidad y alcance del piloto.
  if (
    row.status === "DRAFT" ||
    row.scope !== "UNIT" ||
    row.retention !== "HIGHEST"
  ) {
    return null;
  }

  const publishedVersion = row.publishedVersion;

  // Verificar integridad de la versión publicada.
  if (
    !row.levelId ||
    !row.unitId ||
    !publishedVersion ||
    publishedVersion.sealedAt === null ||
    publishedVersion.assessmentId !== row.id ||
    publishedVersion.id !== row.publishedVersionId
  ) {
    throw new Error("STUDENT_ASSESSMENT_INVALID_SOURCE");
  }

  // PostgreSQL permite como máximo un intento OPEN.
  if (row.attempts.length > 1) {
    throw new Error("STUDENT_ASSESSMENT_MULTIPLE_OPEN_ATTEMPTS");
  }

  const openAttempt = row.attempts[0] ?? null;

  if (
    openAttempt &&
    (openAttempt.version.sealedAt === null ||
      openAttempt.version.assessmentId !== row.id ||
      openAttempt.version.id !== openAttempt.versionId)
  ) {
    throw new Error("STUDENT_ASSESSMENT_INVALID_ATTEMPT");
  }

  const availability = evaluateAssessmentAvailability({
    status: row.status,
    publishedVersion,
    attemptsConsumed: row._count.attempts,
    openAttempt,
    serverNow,
  });

  if (!availability) {
    return null;
  }

  const resumableAttempt: StudentResumableAttemptDto | null =
    availability.canResume && openAttempt
      ? {
          id: openAttempt.id,
          number: openAttempt.number,
          state: "OPEN",
          versionId: openAttempt.versionId,
          revision: openAttempt.revision,
          startedAt: openAttempt.startedAt.toISOString(),
          expiresAt: openAttempt.expiresAt?.toISOString() ?? null,
          version: toVersionDto(openAttempt.version),
        }
      : null;

  return {
    id: row.id,
    courseId: row.courseId,
    levelId: row.levelId,
    unitId: row.unitId,
    scope: row.scope,
    status: row.status,
    retention: row.retention,

    publishedVersion: toVersionDto(publishedVersion),

    attemptsConsumed: availability.attemptsConsumed,
    remainingAttempts: availability.remainingAttempts,
    availability: availability.availability,
    canStart: availability.canStart,
    canResume: availability.canResume,

    resumableAttempt,
  };
}
