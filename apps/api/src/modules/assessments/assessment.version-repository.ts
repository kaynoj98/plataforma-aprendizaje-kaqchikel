import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../errors/app-error.js";

import { clonePublishedVersion } from "./assessment.version-cloner.js";

import type { CreateAssessmentVersionInput } from "./assessment.version-schema.js";

import type {
  PublicationCandidate,
  PublicationVersion,
} from "./assessment.publish-validation.js";

const conflict = (code: string, message: string) =>
  new AppError(409, code, message);

interface LockedAssessment {
  id: string;
  courseId: string;
  levelId: string | null;
  unitId: string | null;
  scope: string;
  status: string;
  retention: string;
  revision: number;
  publishedVersionId: string | null;
}

export async function createAssessmentVersion(
  id: string,
  actorId: string,
  input: CreateAssessmentVersionInput,
) {
  return prisma.$transaction(
    async (tx) => {
      // 1. Verify and lock the active administrator.

      const actors = await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM users
      WHERE id = ${actorId}::uuid
        AND role = 'ADMIN'
        AND status = 'ACTIVE'
      FOR SHARE
    `;

      if (actors.length !== 1) {
        throw new AppError(
          403,
          "INSUFFICIENT_PERMISSIONS",
          "La cuenta no está autorizada.",
        );
      }

      // 2. Lock the parent assessment.

      const rows = await tx.$queryRaw<LockedAssessment[]>`
      SELECT
        id,
        course_id AS "courseId",
        level_id AS "levelId",
        unit_id AS "unitId",
        scope,
        status,
        retention,
        revision,
        published_version_id AS "publishedVersionId"
      FROM assessments
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;

      const assessment = rows[0];

      if (!assessment) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      }

      // 3. Verify the expected revision.

      if (assessment.revision !== input.expectedRevision) {
        throw conflict(
          "ASSESSMENT_REVISION_CONFLICT",
          "La evaluación cambió. Consulta su revisión actual.",
        );
      }

      // 4. Verify assessment eligibility.

      if (
        assessment.status !== "PUBLISHED" ||
        assessment.scope !== "UNIT" ||
        assessment.retention !== "HIGHEST"
      ) {
        throw conflict(
          "ASSESSMENT_VERSION_NOT_ALLOWED",
          "La evaluación no permite crear nuevas versiones.",
        );
      }

      if (!assessment.publishedVersionId) {
        throw conflict(
          "ASSESSMENT_VERSION_SOURCE_INVALID",
          "No existe una versión publicada válida.",
        );
      }

      // 5. Reject an existing editable draft.

      const existingDraft = await tx.assessmentVersion.findFirst({
        where: {
          assessmentId: id,
          sealedAt: null,
        },

        select: {
          id: true,
        },
      });

      if (existingDraft) {
        throw conflict(
          "ASSESSMENT_DRAFT_ALREADY_EXISTS",
          "La evaluación ya contiene un borrador editable.",
        );
      }

      // 6. Verify academic hierarchy.

      const hierarchy = await tx.$queryRaw<{ id: string }[]>`
      SELECT c.id
      FROM courses c

      INNER JOIN course_levels l
        ON l.course_id = c.id

      INNER JOIN course_units u
        ON u.level_id = l.id

      WHERE c.id = ${assessment.courseId}::uuid

        AND l.id = ${assessment.levelId}::uuid

        AND u.id = ${assessment.unitId}::uuid

        AND c.deleted_at IS NULL

        AND l.deleted_at IS NULL

        AND u.deleted_at IS NULL

      FOR SHARE OF c, l, u
    `;

      if (hierarchy.length !== 1) {
        throw conflict(
          "ASSESSMENT_VERSION_SOURCE_INVALID",
          "La jerarquía académica no es válida.",
        );
      }

      // 7. Read the current sealed version.

      const storedSource = await tx.assessmentVersion.findFirst({
        where: {
          id: assessment.publishedVersionId,
          assessmentId: id,

          sealedAt: {
            not: null,
          },
        },

        select: {
          id: true,
          number: true,
          title: true,
          instructions: true,
          passMark: true,
          maxAttempts: true,
          algorithm: true,
          solutionPolicy: true,
          opensAt: true,
          closesAt: true,
          releaseAt: true,
          sealedAt: true,

          _count: {
            select: {
              attempts: true,
            },
          },

          questions: {
            take: 51,

            orderBy: [{ position: "asc" }, { id: "asc" }],

            select: {
              id: true,
              type: true,
              position: true,
              prompt: true,
              feedback: true,
              weight: true,
              rubric: true,
              mediaId: true,
              mediaSnapshot: true,

              _count: {
                select: {
                  pairs: true,
                },
              },

              options: {
                take: 11,

                orderBy: [{ position: "asc" }, { id: "asc" }],

                select: {
                  id: true,
                  position: true,
                  label: true,
                },
              },
            },
          },
        },
      });

      if (!storedSource || !storedSource.sealedAt) {
        throw conflict(
          "ASSESSMENT_VERSION_SOURCE_INVALID",
          "La versión publicada no es válida.",
        );
      }

      // 8. Adapt the stored version to C2 types.

      const candidate: PublicationCandidate = {
        id: assessment.id,
        courseId: assessment.courseId,
        levelId: assessment.levelId,
        unitId: assessment.unitId,
        scope: assessment.scope,
        status: assessment.status,
        retention: assessment.retention,
        revision: assessment.revision,
        drafts: [],
      };

      const source: PublicationVersion = {
        id: storedSource.id,
        title: storedSource.title,
        instructions: storedSource.instructions,
        passMark: storedSource.passMark.toFixed(2),
        maxAttempts: storedSource.maxAttempts,
        algorithm: storedSource.algorithm,
        solutionPolicy: storedSource.solutionPolicy,
        opensAt: storedSource.opensAt,
        closesAt: storedSource.closesAt,
        releaseAt: storedSource.releaseAt,
        sealedAt: storedSource.sealedAt,
        attemptCount: storedSource._count.attempts,

        questions: storedSource.questions.map((q) => ({
          id: q.id,
          type: q.type,
          position: q.position,
          prompt: q.prompt,
          feedback: q.feedback,
          weight: q.weight.toFixed(4),
          rubric: q.rubric,
          mediaId: q.mediaId,
          mediaSnapshot: q.mediaSnapshot,
          pairCount: q._count.pairs,

          options: q.options,
        })),
      };

      // 9. Generate an independent academic definition.

      const cloned = clonePublishedVersion(candidate, source, {
        hierarchyMatches: true,
        publishedVersionMatches: true,
      });

      // 10. Calculate the next version number.

      const versionNumbers = await tx.assessmentVersion.aggregate({
        where: {
          assessmentId: id,
        },

        _max: {
          number: true,
        },
      });

      const highestNumber = versionNumbers._max.number;

      if (
        highestNumber === null ||
        !Number.isInteger(highestNumber) ||
        highestNumber < storedSource.number ||
        highestNumber < 1 ||
        highestNumber >= 2147483647
      ) {
        throw conflict(
          "ASSESSMENT_VERSION_NUMBER_INVALID",
          "No es posible asignar un nuevo número de versión.",
        );
      }

      const nextNumber = highestNumber + 1;

      // 11. Persist the new editable version.

      const draftVersion = await tx.assessmentVersion.create({
        data: {
          id: cloned.id,
          assessmentId: id,
          number: nextNumber,
          title: cloned.title,
          instructions: cloned.instructions,
          passMark: cloned.passMark,
          maxAttempts: cloned.maxAttempts,
          algorithm: cloned.algorithm,
          solutionPolicy: cloned.solutionPolicy,
          opensAt: cloned.opensAt,
          closesAt: cloned.closesAt,
          releaseAt: cloned.releaseAt,
          sealedAt: null,
        },

        select: {
          id: true,
          number: true,
          sealedAt: true,
        },
      });

      // 12. Persist cloned questions.

      const insertedQuestions = await tx.assessmentQuestion.createMany({
        data: cloned.questions.map((q) => ({
          id: q.id,

          versionId: draftVersion.id,

          type: q.type,

          position: q.position,

          prompt: q.prompt,

          feedback: q.feedback,

          weight: q.weight,

          rubric: q.rubric,

          mediaId: null,
        })),
      });

      if (insertedQuestions.count !== cloned.questions.length) {
        throw new Error("ASSESSMENT_VERSION_QUESTION_COUNT_MISMATCH");
      }

      // 13. Persist cloned options.

      const optionRows = cloned.questions.flatMap((q) =>
        q.options.map((option) => ({
          id: option.id,

          questionId: q.id,

          position: option.position,

          label: option.label,
        })),
      );

      const insertedOptions = await tx.assessmentOption.createMany({
        data: optionRows,
      });

      if (insertedOptions.count !== optionRows.length) {
        throw new Error("ASSESSMENT_VERSION_OPTION_COUNT_MISMATCH");
      }

      // 14. Increment the assessment revision.

      const updated = await tx.assessment.update({
        where: {
          id,

          revision: input.expectedRevision,

          status: "PUBLISHED",

          publishedVersionId: assessment.publishedVersionId,
        },

        data: {
          revision: {
            increment: 1,
          },
        },

        select: {
          id: true,
          status: true,
          revision: true,
          publishedVersionId: true,
        },
      });

      // 15. Record the version creation audit.

      await tx.auditLog.create({
        data: {
          actorUserId: actorId,

          action: "ASSESSMENT_VERSION_CREATED",

          entityType: "Assessment",

          entityId: id,

          oldValues: {
            revision: assessment.revision,
            status: assessment.status,

            publishedVersionId: assessment.publishedVersionId,

            draftVersionId: null,
          },

          newValues: {
            revision: updated.revision,
            status: updated.status,

            publishedVersionId: updated.publishedVersionId,

            sourceVersionId: storedSource.id,

            sourceVersionNumber: storedSource.number,

            draftVersionId: draftVersion.id,

            draftVersionNumber: draftVersion.number,

            sealedAt: null,

            questionCount: insertedQuestions.count,

            optionCount: insertedOptions.count,
          },
        },

        select: {
          id: true,
        },
      });

      // 16. Return the administrative response.

      return {
        id: updated.id,

        status: updated.status,

        revision: updated.revision,

        publishedVersionId: updated.publishedVersionId,

        draftVersionId: draftVersion.id,

        draftVersion,
      };
    },
    {
      isolationLevel: "ReadCommitted",
    },
  );
}
