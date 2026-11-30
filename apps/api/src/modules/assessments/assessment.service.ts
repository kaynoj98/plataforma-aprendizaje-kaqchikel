import { AppError } from "../../errors/app-error.js";
import { archiveAssessment } from "./assessment.archive-repository.js";
import type { ArchiveAssessmentInput } from "./assessment.archive-schema.js";
import { assessmentRepository } from "./assessment.repository.js";
import type { EditDraftInput } from "./assessment.draft-schema.js";
import type {
  AssessmentDetailQuery,
  AssessmentListQuery,
  CreateAssessmentInput,
} from "./assessment.schemas.js";
import { validateStoredPublication } from "./assessment.publish-validation.js";
import { publishAssessment } from "./assessment.publish-repository.js";
import type { PublishAssessmentInput } from "./assessment.publish-schema.js";
import { createAssessmentVersion } from "./assessment.version-repository.js";
import type { CreateAssessmentVersionInput } from "./assessment.version-schema.js";

function pagination(totalItems: number, query: AssessmentDetailQuery) {
  return {
    page: query.page,
    pageSize: query.pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / query.pageSize),
  };
}
async function safely<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Do not pass raw Prisma diagnostics (schema, SQL, connection info) to the global logger.
    throw new AppError(
      500,
      "ASSESSMENT_READ_FAILED",
      "No fue posible consultar las evaluaciones.",
    );
  }
}
export const assessmentService = {
  async archive(id: string, actorId: string, input: ArchiveAssessmentInput) {
    try {
      return await archiveAssessment(id, actorId, input);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error !== null && typeof error === "object" && "code" in error &&
        ["P2002", "P2034", "P2025"].includes(String(error.code))) {
        throw new AppError(409, "ASSESSMENT_ARCHIVE_CONFLICT",
          "La evaluación cambió. Consulta su estado antes de reintentar.");
      }
      throw new AppError(500, "ASSESSMENT_ARCHIVE_FAILED", "No fue posible archivar la evaluación.");
    }
  },
  editor(id: string) {
    return safely(async () => {
      const result = await assessmentRepository.editor(id);

      if (!result) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      }

      const { versions, publishedVersion, ...assessment } = result;
      const draft = versions[0] ?? null;

      return {
        ...assessment,

        canEditDraft: assessment.status !== "ARCHIVED" && draft !== null,

        publishedVersion: publishedVersion
          ? {
              ...publishedVersion,
              passMark: publishedVersion.passMark.toString(),
            }
          : null,

        draftVersion: draft
          ? {
              ...draft,
              passMark: draft.passMark.toString(),

              questions: draft.questions.map((question) => ({
                ...question,
                weight: question.weight.toString(),
              })),
            }
          : null,
      };
    });
  },

  preview(id: string) {
    return safely(async () => {
      const result = await assessmentRepository.preview(id);

      if (!result) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      }

      if (result.status === "ARCHIVED") {
        throw new AppError(
          409,
          "ASSESSMENT_ARCHIVED",
          "La evaluación está archivada.",
        );
      }

      const draft = result.versions[0];

      if (!draft) {
        throw new AppError(
          409,
          "ASSESSMENT_DRAFT_NOT_FOUND",
          "No existe un borrador disponible para la vista previa.",
        );
      }

      return {
        assessmentId: result.id,
        courseId: result.courseId,
        levelId: result.levelId,
        unitId: result.unitId,
        scope: result.scope,
        status: result.status,
        revision: result.revision,

        preview: {
          versionId: draft.id,
          versionNumber: draft.number,
          title: draft.title,
          instructions: draft.instructions,
          passMark: draft.passMark.toString(),
          maxAttempts: draft.maxAttempts,
          questionCount: draft.questions.length,

          questions: draft.questions.map((question) => ({
            id: question.id,
            type: question.type,
            position: question.position,
            prompt: question.prompt,

            options: question.options.map((option) => ({
              id: option.id,
              position: option.position,
              label: option.label,
            })),
          })),
        },
      };
    });
  },

  validation(id: string) {
    return safely(async () => {
      const result = await assessmentRepository.validation(id);

      if (!result) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      }

      const { candidate, integrity } = result;

      const validation = validateStoredPublication(candidate, integrity);

      return {
        assessmentId: candidate.id,
        revision: candidate.revision,

        draftVersionId:
          candidate.drafts.length === 1 ? candidate.drafts[0]!.id : null,

        valid: validation.valid,
        issues: validation.issues,
      };
    });
  },

  async replaceDraft(id: string, actorId: string, input: EditDraftInput) {
    try {
      return await assessmentRepository.replaceDraft(id, actorId, input);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["P2002", "P2034"].includes(String(error.code))
      ) {
        throw new AppError(
          409,
          "ASSESSMENT_DRAFT_CONFLICT",
          "El borrador o sus identificadores cambiaron. Consulta antes de reintentar.",
        );
      }
      throw new AppError(
        500,
        "ASSESSMENT_DRAFT_UPDATE_FAILED",
        "No fue posible guardar el borrador.",
      );
    }
  },
  async create(
    courseId: string,
    actorId: string,
    input: CreateAssessmentInput,
  ) {
    try {
      return await assessmentRepository.create(courseId, actorId, input);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        500,
        "ASSESSMENT_CREATE_FAILED",
        "No fue posible crear la evaluación.",
      );
    }
  },
  list(courseId: string, query: AssessmentListQuery) {
    return safely(async () => {
      const result = await assessmentRepository.list(courseId, query);
      if (!result)
        throw new AppError(404, "COURSE_NOT_FOUND", "El curso no existe.");
      return {
        data: result.rows.map(({ versions, ...row }) => ({
          ...row,
          draftVersion: versions[0] ?? null,
        })),
        pagination: pagination(result.totalItems, query),
      };
    });
  },
  detail(id: string, query: AssessmentDetailQuery) {
    return safely(async () => {
      const result = await assessmentRepository.detail(id, query);
      if (!result)
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no existe.",
        );
      const { versions, ...assessment } = result.assessment;
      return {
        ...assessment,
        draftVersion: versions[0] ?? null,
        publishedVersions: result.publishedVersions,
        versionsPagination: pagination(result.totalItems, query),
      };
    });
  },

  async publish(id: string, actorId: string, input: PublishAssessmentInput) {
    try {
      return await publishAssessment(id, actorId, input);
    } catch (error) {
      // Preserve controlled domain errors.

      if (error instanceof AppError) {
        throw error;
      }

      // Translate known database conflicts.

      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["P2002", "P2034", "P2025"].includes(String(error.code))
      ) {
        throw new AppError(
          409,
          "ASSESSMENT_PUBLICATION_CONFLICT",
          "No fue posible completar la publicación debido a un conflicto. Consulta la evaluación antes de reintentar.",
        );
      }

      // Never expose internal database diagnostics.

      throw new AppError(
        500,
        "ASSESSMENT_PUBLICATION_FAILED",
        "No fue posible publicar la evaluación.",
      );
    }
  },
  async createVersion(
    id: string,
    actorId: string,
    input: CreateAssessmentVersionInput,
  ) {
    try {
      return await createAssessmentVersion(id, actorId, input);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        ["P2002", "P2034", "P2025"].includes(String(error.code))
      ) {
        throw new AppError(
          409,
          "ASSESSMENT_VERSION_CONFLICT",
          "La evaluación o sus versiones cambiaron. Consulta su estado antes de reintentar.",
        );
      }

      throw new AppError(
        500,
        "ASSESSMENT_VERSION_CREATE_FAILED",
        "No fue posible crear la nueva versión.",
      );
    }
  },
};
