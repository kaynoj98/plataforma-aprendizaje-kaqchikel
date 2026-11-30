import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../errors/app-error.js";

import type { PublishAssessmentInput } from "./assessment.publish-schema.js";

import { readPublicationCandidate } from "./assessment.repository.js";

import { validateStoredPublication } from "./assessment.publish-validation.js";

export async function publishAssessment(
  id: string,
  actorId: string,
  input: PublishAssessmentInput,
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

      // 2. Lock the assessment.

      const assessments = await tx.$queryRaw<
        {
          id: string;
          revision: number;
          status: string;
          publishedVersionId: string | null;
        }[]
      >`
        SELECT
          id,
          revision,
          status,
          published_version_id AS "publishedVersionId"
        FROM assessments
        WHERE id = ${id}::uuid
        FOR UPDATE
      `;

      const assessment = assessments[0];

      if (!assessment) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      }

      // 3. Check revision after acquiring the lock.

      if (assessment.revision !== input.expectedRevision) {
        throw new AppError(
          409,
          "ASSESSMENT_REVISION_CONFLICT",
          "La evaluación cambió. Consulta su revisión antes de publicar.",
        );
      }

      if (assessment.status === "ARCHIVED") {
        throw new AppError(
          409,
          "ASSESSMENT_NOT_EDITABLE",
          "La evaluación está archivada.",
        );
      }

      // 4. Lock the editable draft.

      const versions = await tx.$queryRaw<
        {
          id: string;
          sealed_at: Date | null;
        }[]
      >`
        SELECT id, sealed_at
        FROM assessment_versions
        WHERE assessment_id = ${id}::uuid
          AND sealed_at IS NULL
        ORDER BY id
        FOR UPDATE
      `;

      const draft = versions[0];

      if (versions.length !== 1 || !draft || draft.sealed_at !== null) {
        throw new AppError(
          409,
          "ASSESSMENT_NO_EDITABLE_DRAFT",
          "No existe un único borrador editable.",
        );
      }

      // 5. Read and validate the locked candidate.

      const stored = await readPublicationCandidate(tx, id);

      if (
        !stored ||
        stored.candidate.revision !== assessment.revision ||
        stored.candidate.drafts.length !== 1 ||
        stored.candidate.drafts[0]?.id !== draft.id
      ) {
        throw new AppError(
          409,
          "ASSESSMENT_PUBLICATION_CONFLICT",
          "No se pudo confirmar la consistencia del borrador.",
        );
      }

      const validation = validateStoredPublication(
        stored.candidate,
        stored.integrity,
      );

      if (!validation.valid) {
        throw new AppError(
          400,
          "ASSESSMENT_PUBLICATION_INVALID",
          "El borrador no cumple las condiciones de publicación. Consulta su diagnóstico de validación.",
        );
      }

      // 6. Seal the validated version.

      const sealedAt = new Date();

      const sealedVersion = await tx.assessmentVersion.update({
        where: {
          id: draft.id,
          assessmentId: id,
          sealedAt: null,
        },

        data: {
          sealedAt,
        },

        select: {
          id: true,
          number: true,
          sealedAt: true,
        },
      });

      // 7. Publish the sealed version.

      const published = await tx.assessment.update({
        where: {
          id,
          revision: input.expectedRevision,
        },

        data: {
          status: "PUBLISHED",
          publishedVersionId: sealedVersion.id,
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

      // 8. Register publication audit.

      await tx.auditLog.create({
        data: {
          actorUserId: actorId,

          action: "ASSESSMENT_PUBLISHED",

          entityType: "Assessment",

          entityId: id,

          oldValues: {
            status: assessment.status,
            revision: assessment.revision,
            publishedVersionId: assessment.publishedVersionId,
            draftVersionId: draft.id,
            sealedAt: null,
          },

          newValues: {
            status: published.status,
            revision: published.revision,
            publishedVersionId: published.publishedVersionId,
            versionNumber: sealedVersion.number,
            sealedAt: sealedAt.toISOString(),
          },
        },

        select: {
          id: true,
        },
      });

      // 9. Return the explicit publication result.

      return {
        id: published.id,
        status: published.status,
        revision: published.revision,
        publishedVersionId: published.publishedVersionId,

        publishedVersion: {
          id: sealedVersion.id,
          number: sealedVersion.number,
          sealedAt: sealedVersion.sealedAt,
        },
      };
    },

    {
      isolationLevel: "ReadCommitted",
    },
  );
}
