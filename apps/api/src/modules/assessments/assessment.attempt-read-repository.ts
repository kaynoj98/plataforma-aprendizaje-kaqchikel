import { prisma } from "../../lib/prisma.js";

import type { Prisma } from "../../generated/prisma/client.js";

import type { AttemptDetailDataDto } from "./assessment.attempt-dto.js";

import {
  canonicalAttemptUuid,
  effectiveAttemptState,
  failAttemptIntegrity,
  inspectAttemptContent,
  parseAttemptContext,
  parseHistoricalAttempt,
} from "./assessment.attempt-policy.js";
import type { AttemptQuestion } from "./assessment.attempt-policy.js";
import { projectAttemptDetail } from "./assessment.attempt-projection.js";

// ======================================================
// SELECTORES INTERNOS
// ======================================================

export const attemptSelect = {
  id: true,
  assessmentId: true,
  courseId: true,
  enrollmentId: true,
  versionId: true,
  requestId: true,
  number: true,
  revision: true,
  state: true,
  startedAt: true,
  expiresAt: true,
} satisfies Prisma.AssessmentAttemptSelect;

export const attemptVersionSelect = {
  id: true,
  assessmentId: true,
  number: true,
  title: true,
  instructions: true,
  passMark: true,
  maxAttempts: true,
  algorithm: true,
  sealedAt: true,
  opensAt: true,
  closesAt: true,
  solutionPolicy: true,
  releaseAt: true,
} satisfies Prisma.AssessmentVersionSelect;

const attemptAssessmentSelect = {
  id: true,
  courseId: true,
  scope: true,
  retention: true,
  status: true,
  publishedVersionId: true,
} satisfies Prisma.AssessmentSelect;

const attemptEnrollmentSelect = {
  id: true,
  courseId: true,
} satisfies Prisma.EnrollmentSelect;

const attemptOptionSelect = {
  id: true,
  questionId: true,
  position: true,
  label: true,
} satisfies Prisma.AssessmentOptionSelect;

const attemptResponseSelect = {
  attemptId: true,
  versionId: true,
  questionId: true,
  payload: true,
} satisfies Prisma.AssessmentResponseSelect;

// ======================================================
// TIPOS INTERNOS
// ======================================================

type AttemptVersionRow = Prisma.AssessmentVersionGetPayload<{
  select: typeof attemptVersionSelect;
}>;

type AttemptQuestionRow = Omit<AttemptQuestion, "options">;

// ======================================================
// TRANSACCIÓN DE SOLO LECTURA
// ======================================================

async function readOnly<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        SET TRANSACTION READ ONLY
      `;

      return work(tx);
    },
    {
      isolationLevel: "RepeatableRead",
    },
  );
}

// ======================================================
// RELOJ POSTGRESQL
// ======================================================

export async function readAttemptServerNow(
  tx: Prisma.TransactionClient,
): Promise<Date> {
  const rows = await tx.$queryRaw<{ now: Date }[]>`
    SELECT date_trunc(
      'milliseconds',
      clock_timestamp()
    ) AS now
  `;

  const now = rows[0]?.now;

  if (
    rows.length !== 1 ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    failAttemptIntegrity();
  }

  return now;
}

// ======================================================
// CONDICIONES DE LA VERSIÓN HISTÓRICA
// ======================================================

export function toAttemptVersionSnapshot(row: AttemptVersionRow) {
  return {
    id: row.id,
    assessmentId: row.assessmentId,
    number: row.number,
    title: row.title,
    instructions: row.instructions,
    passMark: row.passMark.toString(),
    maxAttempts: row.maxAttempts,
    algorithm: row.algorithm,
    sealedAt: row.sealedAt,
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    solutionPolicy: row.solutionPolicy,
    releaseAt: row.releaseAt,
  };
}

// ======================================================
// LECTURA SEGURA DEL CONTENIDO HISTÓRICO
// ======================================================

export async function readAttemptQuestions(
  tx: Prisma.TransactionClient,
  versionId: string,
): Promise<AttemptQuestion[]> {
  const id = canonicalAttemptUuid(versionId);

  // No recuperar rubric, feedback, weight,
  // media_snapshot ni datos privados de almacenamiento.
  //
  // Únicamente se consulta la existencia del manifiesto
  // multimedia y el número de parejas.

  const questions = await tx.$queryRaw<AttemptQuestionRow[]>`
      SELECT
        q.id,
        q.version_id AS "versionId",
        q.type::text AS type,
        q.position,
        q.prompt,
        q.media_id AS "mediaId",
        (q.media_snapshot IS NOT NULL)
          AS "hasMediaSnapshot",
        (
          SELECT COUNT(*)::integer
          FROM public.assessment_matching_pairs AS p
          WHERE p.question_id = q.id
        ) AS "pairCount"
      FROM public.assessment_questions AS q
      WHERE q.version_id = ${id}::uuid
      ORDER BY q.position ASC, q.id ASC
      LIMIT 51
    `;

  // El límite 51 permite detectar un exceso sin
  // convertirlo silenciosamente en 50 preguntas.

  if (questions.length < 1 || questions.length > 50) {
    failAttemptIntegrity();
  }

  const questionIds = questions.map((question) => question.id);

  const options = await tx.assessmentOption.findMany({
    where: {
      questionId: {
        in: questionIds,
      },
    },

    select: attemptOptionSelect,

    orderBy: [{ questionId: "asc" }, { position: "asc" }, { id: "asc" }],
  });

  const optionsByQuestion = new Map<string, AttemptQuestion["options"]>();

  for (const question of questions) {
    if (optionsByQuestion.has(question.id)) {
      failAttemptIntegrity();
    }

    optionsByQuestion.set(question.id, []);
  }

  for (const option of options) {
    const group = optionsByQuestion.get(option.questionId);

    if (!group) {
      failAttemptIntegrity();
    }

    group.push({
      id: option.id,
      questionId: option.questionId,
      position: option.position,
      label: option.label,
    });
  }

  return questions.map((question) => ({
    id: question.id,
    versionId: question.versionId,
    type: question.type,
    position: question.position,
    prompt: question.prompt,
    mediaId: question.mediaId,
    hasMediaSnapshot: question.hasMediaSnapshot,
    pairCount: question.pairCount,
    options: optionsByQuestion.get(question.id) ?? [],
  }));
}

// ======================================================
// REPOSITORIO DE CONSULTA DE INTENTOS
// ======================================================

const publishedHierarchy = {
  status: "PUBLISHED",
  deletedAt: null,
} as const;

export const assessmentAttemptReadRepository = {
  async detail(
    attemptId: string,
    userId: string,
  ): Promise<AttemptDetailDataDto | null> {
    const id = canonicalAttemptUuid(attemptId);
    const actorId = canonicalAttemptUuid(userId);

    return readOnly(async (tx) => {
      const serverNow = await readAttemptServerNow(tx);

      // La propiedad y la visibilidad académica se
      // comprueban en la consulta, no después de cargar
      // un intento perteneciente a otro estudiante.

      const row = await tx.assessmentAttempt.findFirst({
        where: {
          id,

          enrollment: {
            is: {
              userId: actorId,

              user: {
                is: {
                  role: "USER",
                  status: "ACTIVE",
                },
              },
            },
          },

          assessment: {
            is: {
              scope: "UNIT",
              retention: "HIGHEST",

              status: {
                in: ["PUBLISHED", "ARCHIVED"],
              },

              course: {
                is: publishedHierarchy,
              },

              level: {
                is: publishedHierarchy,
              },

              unit: {
                is: publishedHierarchy,
              },
            },
          },
        },

        select: {
          ...attemptSelect,

          assessment: {
            select: attemptAssessmentSelect,
          },

          enrollment: {
            select: attemptEnrollmentSelect,
          },

          version: {
            select: attemptVersionSelect,
          },
        },
      });

      // El servicio convertirá null en el 404 uniforme
      // ASSESSMENT_ATTEMPT_NOT_FOUND durante D2.5.

      if (!row) {
        return null;
      }

      if (row.id !== id) {
        failAttemptIntegrity();
      }

      const context = parseAttemptContext({
        assessment: row.assessment,
        enrollment: row.enrollment,
        serverNow,
      });

      const historical = parseHistoricalAttempt(
        context,
        row,
        toAttemptVersionSnapshot(row.version),
      );

      const input = {
        context,
        attempt: historical.attempt,
        version: historical.version,
      };

      const state = effectiveAttemptState(historical.attempt, serverNow);

      // Intentos terminales o efectivamente vencidos:
      // no consultar preguntas ni respuestas.

      if (state !== "OPEN") {
        return projectAttemptDetail(input);
      }

      // La versión se obtiene del intento histórico,
      // no del puntero publicado actualmente.

      const questions = await readAttemptQuestions(tx, historical.version.id);

      const content = inspectAttemptContent(historical.version, questions);

      // OPEN incompatible:
      // devolver exclusivamente metadatos.
      // No recuperar payloads de respuestas.

      if (!content.supported) {
        return projectAttemptDetail({
          ...input,
          questions,
        });
      }

      // Las respuestas solo se leen para el intento
      // propio, vigente y compatible.

      const responses = await tx.assessmentResponse.findMany({
        where: {
          attemptId: historical.attempt.id,
        },

        select: attemptResponseSelect,

        take: 51,
      });

      return projectAttemptDetail({
        ...input,
        questions,
        responses,
      });
    });
  },
};
