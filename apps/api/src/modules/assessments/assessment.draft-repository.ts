import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors/app-error.js";
import type { EditDraftInput } from "./assessment.draft-schema.js";

const conflict = (code: string, message: string) => new AppError(409, code, message);
const snapshot = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const configSelect = {
  id: true, number: true, sealedAt: true, title: true, instructions: true,
  passMark: true, maxAttempts: true, opensAt: true, closesAt: true,
  solutionPolicy: true, releaseAt: true,
} satisfies Prisma.AssessmentVersionSelect;

export async function replaceDraft(id: string, actorId: string, input: EditDraftInput) {
  return prisma.$transaction(async tx => {
    // Same actor-first ordering as B1. Then assessment -> version -> children.
    const actor = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id=${actorId}::uuid AND role='ADMIN' AND status='ACTIVE' FOR SHARE
    `;
    if (!actor.length) throw new AppError(403, "INSUFFICIENT_PERMISSIONS", "La cuenta no está autorizada.");
    const rows = await tx.$queryRaw<{ id: string; revision: number; status: string }[]>`
      SELECT id,revision,status FROM assessments WHERE id=${id}::uuid FOR UPDATE
    `;
    const assessment = rows[0];
    if (!assessment) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "La evaluación no existe.");
    if (assessment.revision !== input.expectedRevision) {
      throw conflict("ASSESSMENT_REVISION_CONFLICT", "El borrador cambió. Consulta su revisión antes de guardar.");
    }
    if (assessment.status === "ARCHIVED") throw conflict("ASSESSMENT_NOT_EDITABLE", "La evaluación está archivada.");
    const versions = await tx.$queryRaw<{ id: string; sealed_at: Date | null }[]>`
      SELECT id,sealed_at FROM assessment_versions
      WHERE assessment_id=${id}::uuid AND sealed_at IS NULL ORDER BY id FOR UPDATE
    `;
    const draft = versions[0];
    if (versions.length !== 1 || !draft || draft.sealed_at !== null) {
      throw conflict("ASSESSMENT_NO_EDITABLE_DRAFT", "No existe un borrador editable.");
    }
    const before = await tx.assessmentVersion.findUniqueOrThrow({
      where: { id: draft.id }, select: { ...configSelect,
        questions: { orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { id: true, type: true, position: true, prompt: true, feedback: true,
            weight: true, rubric: true, mediaId: true, mediaSnapshot: true,
            options: { orderBy: [{ position: "asc" }, { id: "asc" }],
              select: { id: true, position: true, label: true } }, _count: { select: { pairs: true } } } } },
    });
    if (before.sealedAt !== null || before.questions.some(q =>
      q.type !== "MULTIPLE_CHOICE" || q.mediaId !== null || q.mediaSnapshot !== null || q._count.pairs > 0) ||
      await tx.assessmentAttempt.count({ where: { versionId: draft.id } })) {
      throw conflict("ASSESSMENT_DRAFT_CONTENT_UNSUPPORTED", "El borrador contiene datos que B2 no puede reemplazar.");
    }
    // Existing UUIDs can only be reused in exactly their current version/parent.
    const questionIds = input.questions.map(q => q.id);
    const optionIds = input.questions.flatMap(q => q.options.map(o => o.id));
    const existingQuestions = await tx.assessmentQuestion.findMany({
      where: { id: { in: questionIds } }, select: { id: true, versionId: true },
    });
    const existingOptions = await tx.assessmentOption.findMany({
      where: { id: { in: optionIds } },
      select: { id: true, questionId: true, question: { select: { versionId: true } } },
    });
    const parents = new Map(input.questions.flatMap(q => q.options.map(o => [o.id, q.id] as const)));
    if (existingQuestions.some(q => q.versionId !== draft.id) ||
      existingOptions.some(o => o.question.versionId !== draft.id || parents.get(o.id) !== o.questionId)) {
      throw new AppError(400, "ASSESSMENT_FOREIGN_CONTENT", "Los identificadores no pertenecen al borrador y pregunta indicados.");
    }
    const { expectedRevision, questions, ...config } = input;
    // Only unsealed current children; delete options before parents (FK RESTRICT).
    // Replacement avoids transient unique-position collisions on swaps; all IDs supplied
    // by the caller are preserved, and omitted draft items are explicitly removed.
    await tx.assessmentOption.deleteMany({ where: { question: { versionId: draft.id } } });
    await tx.assessmentQuestion.deleteMany({ where: { versionId: draft.id } });
    const updated = await tx.assessmentVersion.update({
      where: { id: draft.id }, data: config, select: configSelect,
    });
    for (const q of [...questions].sort((a, b) => a.position - b.position)) {
      const { options, ...data } = q;
      await tx.assessmentQuestion.create({
        data: { ...data, versionId: draft.id, rubric: snapshot(q.rubric) }, select: { id: true },
      });
      if (options.length) await tx.assessmentOption.createMany({
        data: [...options].sort((a, b) => a.position - b.position).map(o => ({ ...o, questionId: q.id })),
      });
    }
    const revision = expectedRevision + 1;
    await tx.assessment.update({ where: { id }, data: { revision }, select: { id: true } });
    await tx.auditLog.create({ data: {
      actorUserId: actorId, action: "ASSESSMENT_DRAFT_UPDATED", entityType: "Assessment", entityId: id,
      oldValues: snapshot({ revision: expectedRevision, draftVersion: before }),
      newValues: snapshot({ revision, draftVersion: { ...updated, questions } }),
    }, select: { id: true } });
    return { id, revision, draftVersionId: draft.id, draftVersion: { ...updated, questions } };
  }, { isolationLevel: "ReadCommitted" });
}
