import { prisma } from "../../lib/prisma.js";

import type { Prisma } from "../../generated/prisma/client.js";

import type { StudentAssessmentListQuery } from "./assessment.student-schema.js";

import type {
  StudentAssessmentListDto,
  StudentAssessmentDetailDto,
} from "./assessment.student-dto.js";

import {
  studentAssessmentSelect,
  toStudentAssessmentDto,
} from "./assessment.student-projection.js";

// Transacción consistente y de solo lectura.
async function readOnly<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;

      return work(tx);
    },
    {
      isolationLevel: "RepeatableRead",
    },
  );
}

// Obtener la hora directamente de PostgreSQL.
async function getServerNow(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<{ now: Date }[]>`
    SELECT date_trunc(
      'milliseconds',
      clock_timestamp()
    ) AS now
  `;

  const now = rows[0]?.now;

  if (!now || !Number.isFinite(now.getTime())) {
    throw new Error("STUDENT_ASSESSMENT_CLOCK_FAILED");
  }

  return now;
}

// Condiciones comunes de una inscripción autorizada.
function authorizedEnrollmentWhere(
  userId: string,
): Prisma.EnrollmentWhereInput {
  return {
    userId,

    user: {
      is: {
        role: "USER",
        status: "ACTIVE",
      },
    },
  };
}

// Condiciones de publicación de los ancestros.
const publishedHierarchy = {
  status: "PUBLISHED",
  deletedAt: null,
} as const;

// Filtro común para listado y detalle.
function visibleAssessmentsWhere(
  courseId: string,
  enrollmentId: string,
  serverNow: Date,
): Prisma.AssessmentWhereInput {
  return {
    courseId,
    scope: "UNIT",
    retention: "HIGHEST",

    course: {
      is: publishedHierarchy,
    },

    level: {
      is: publishedHierarchy,
    },

    unit: {
      is: publishedHierarchy,
    },

    OR: [
      {
        status: "PUBLISHED",
      },
      {
        status: "ARCHIVED",

        attempts: {
          some: {
            enrollmentId,
            state: "OPEN",

            OR: [
              {
                expiresAt: null,
              },
              {
                expiresAt: {
                  gt: serverNow,
                },
              },
            ],
          },
        },
      },
    ],
  };
}

export const studentAssessmentRepository = {
  async list(
    courseId: string,
    userId: string,
    query: StudentAssessmentListQuery,
  ): Promise<StudentAssessmentListDto | null> {
    return readOnly(async (tx) => {
      const serverNow = await getServerNow(tx);

      const enrollment = await tx.enrollment.findFirst({
        where: {
          ...authorizedEnrollmentWhere(userId),
          courseId,

          course: {
            is: publishedHierarchy,
          },
        },

        select: {
          id: true,
          courseId: true,
        },
      });

      if (!enrollment) {
        return null;
      }

      const where = visibleAssessmentsWhere(
        enrollment.courseId,
        enrollment.id,
        serverNow,
      );

      const totalItems = await tx.assessment.count({
        where,
      });

      const rows = await tx.assessment.findMany({
        where,

        select: studentAssessmentSelect(enrollment.id),

        orderBy: [{ createdAt: "desc" }, { id: "desc" }],

        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });

      const assessments = rows.map((row) => {
        const dto = toStudentAssessmentDto(row, serverNow);

        if (!dto) {
          throw new Error("STUDENT_ASSESSMENT_VISIBILITY_MISMATCH");
        }

        return dto;
      });

      return {
        assessments,

        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          totalItems,
          totalPages: Math.ceil(totalItems / query.pageSize),
        },

        serverNow: serverNow.toISOString(),
      };
    });
  },

  async detail(
    id: string,
    userId: string,
  ): Promise<StudentAssessmentDetailDto | null> {
    return readOnly(async (tx) => {
      const serverNow = await getServerNow(tx);

      // Resolver la inscripción a partir del usuario
      // autenticado y del curso de la evaluación.
      const enrollment = await tx.enrollment.findFirst({
        where: {
          ...authorizedEnrollmentWhere(userId),

          course: {
            is: {
              ...publishedHierarchy,

              assessments: {
                some: {
                  id,
                },
              },
            },
          },
        },

        select: {
          id: true,
          courseId: true,
        },
      });

      if (!enrollment) {
        return null;
      }

      const row = await tx.assessment.findFirst({
        where: {
          ...visibleAssessmentsWhere(
            enrollment.courseId,
            enrollment.id,
            serverNow,
          ),

          id,
        },

        select: studentAssessmentSelect(enrollment.id),
      });

      if (!row) {
        return null;
      }

      const assessment = toStudentAssessmentDto(row, serverNow);

      if (!assessment) {
        throw new Error("STUDENT_ASSESSMENT_VISIBILITY_MISMATCH");
      }

      return {
        assessment,
        serverNow: serverNow.toISOString(),
      };
    });
  },
};
