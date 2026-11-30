import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../errors/app-error.js";
import type { ArchiveAssessmentInput } from "./assessment.archive-schema.js";

interface LockedAssessment {
  id: string;
  status: string;
  revision: number;
  scope: string;
  retention: string;
  publishedVersionId: string | null;
}

export async function archiveAssessment(id: string, actorId: string, input: ArchiveAssessmentInput) {
  return prisma.$transaction(async tx => {
    // Same lock order as B2/C3/C4: actor, then parent assessment.
    const actors = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users
      WHERE id = ${actorId}::uuid AND role = 'ADMIN' AND status = 'ACTIVE'
      FOR SHARE
    `;
    if (actors.length !== 1) {
      throw new AppError(403, "INSUFFICIENT_PERMISSIONS", "La cuenta no está autorizada.");
    }
    const rows = await tx.$queryRaw<LockedAssessment[]>`
      SELECT id, status, revision, scope, retention,
        published_version_id AS "publishedVersionId"
      FROM assessments WHERE id = ${id}::uuid FOR UPDATE
    `;
    const assessment = rows[0];
    if (!assessment) {
      throw new AppError(404, "ASSESSMENT_NOT_FOUND", "La evaluación no existe.");
    }
    if (assessment.revision !== input.expectedRevision) {
      throw new AppError(409, "ASSESSMENT_REVISION_CONFLICT", "La evaluación cambió. Consulta su revisión antes de archivar.");
    }
    if (assessment.status !== "PUBLISHED" || assessment.scope !== "UNIT" || assessment.retention !== "HIGHEST") {
      throw new AppError(409, "ASSESSMENT_ARCHIVE_NOT_ALLOWED", "La evaluación no permite el archivado en este piloto.");
    }
    if (!assessment.publishedVersionId) {
      throw new AppError(409, "ASSESSMENT_ARCHIVE_SOURCE_INVALID", "No existe una versión publicada válida.");
    }
    // Withdrawal does not revalidate content, ancestor publication or dates.
    // The sealed source is immutable; no draft or historical content is written.
    const source = await tx.assessmentVersion.findFirst({
      where: {
        id: assessment.publishedVersionId,
        assessmentId: id,
        sealedAt: { not: null },
      },
      select: { id: true },
    });
    if (!source) {
      throw new AppError(409, "ASSESSMENT_ARCHIVE_SOURCE_INVALID", "El puntero publicado no identifica una versión propia sellada.");
    }
    const updated = await tx.assessment.update({
      where: {
        id, revision: input.expectedRevision, status: "PUBLISHED",
        publishedVersionId: assessment.publishedVersionId,
      },
      data: { status: "ARCHIVED", revision: { increment: 1 } },
      select: { id: true, status: true, revision: true, publishedVersionId: true },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: actorId,
        action: "ASSESSMENT_ARCHIVED",
        entityType: "Assessment",
        entityId: id,
        oldValues: {
          status: assessment.status, revision: assessment.revision,
          publishedVersionId: assessment.publishedVersionId,
        },
        newValues: {
          status: updated.status, revision: updated.revision,
          publishedVersionId: updated.publishedVersionId, reason: input.reason,
        },
      },
      select: { id: true },
    });
    return updated;
  }, { isolationLevel: "ReadCommitted" });
}
