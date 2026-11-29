import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { replaceDraft } from "./assessment.draft-repository.js";
import { AppError } from "../../errors/app-error.js";
import type {
  AssessmentDetailQuery,
  AssessmentListQuery,
  CreateAssessmentInput,
} from "./assessment.schemas.js";
import type {
  PublicationCandidate,
  PublicationIntegrity,
} from "./assessment.publish-validation.js";

const versionSummary = {
  id: true,
  number: true,
  title: true,
  sealedAt: true,
} satisfies Prisma.AssessmentVersionSelect;
const versionConfig = {
  ...versionSummary,
  instructions: true,
  passMark: true,
  maxAttempts: true,
  opensAt: true,
  closesAt: true,
  solutionPolicy: true,
  releaseAt: true,
  algorithm: true,
  _count: { select: { questions: true } },
} satisfies Prisma.AssessmentVersionSelect;

// Complete draft definition for the private administrative editor.
const editorVersionSelect = {
  ...versionConfig,

  questions: {
    orderBy: [{ position: "asc" }, { id: "asc" }],

    select: {
      id: true,
      type: true,
      position: true,
      prompt: true,
      feedback: true,
      weight: true,
      rubric: true,

      options: {
        orderBy: [{ position: "asc" }, { id: "asc" }],

        select: {
          id: true,
          position: true,
          label: true,
        },
      },
    },
  },
} satisfies Prisma.AssessmentVersionSelect;

// Student-oriented projection for administrative preview.
// Never include correction rubrics or private feedback.
const previewVersionSelect = {
  id: true,
  number: true,
  title: true,
  instructions: true,
  passMark: true,
  maxAttempts: true,

  questions: {
    orderBy: [{ position: "asc" }, { id: "asc" }],

    select: {
      id: true,
      type: true,
      position: true,
      prompt: true,

      options: {
        orderBy: [{ position: "asc" }, { id: "asc" }],

        select: {
          id: true,
          position: true,
          label: true,
        },
      },
    },
  },
} satisfies Prisma.AssessmentVersionSelect;

const publicationVersionSelect = {
  id: true,
  sealedAt: true,
  algorithm: true,
  title: true,
  instructions: true,
  passMark: true,
  maxAttempts: true,
  opensAt: true,
  closesAt: true,
  releaseAt: true,
  solutionPolicy: true,

  questions: {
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

      options: {
        orderBy: [{ position: "asc" }, { id: "asc" }],

        select: {
          id: true,
          position: true,
          label: true,
        },
      },

      _count: {
        select: {
          pairs: true,
        },
      },
    },
  },
} satisfies Prisma.AssessmentVersionSelect;

// No content, rubrics, answers, authors, manifests or storage keys in these DTOs.
export const assessmentListSelect = {
  id: true,
  courseId: true,
  levelId: true,
  unitId: true,
  scope: true,
  status: true,
  revision: true,
  retention: true,
  createdAt: true,
  publishedVersion: { select: versionSummary },
  versions: { where: { sealedAt: null }, take: 1, select: versionSummary },
} satisfies Prisma.AssessmentSelect;

async function readOnly<T>(
  read: (tx: Prisma.TransactionClient) => Promise<T>,
  isolationLevel: "ReadCommitted" | "RepeatableRead" = "ReadCommitted",
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;

      return read(tx);
    },
    {
      isolationLevel,
    },
  );
}

export async function readPublicationCandidate(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<{
  candidate: PublicationCandidate;
  integrity: PublicationIntegrity;
} | null> {
  const assessment = await tx.assessment.findUnique({
    where: { id },

    select: {
      id: true,
      courseId: true,
      levelId: true,
      unitId: true,

      scope: true,
      status: true,
      retention: true,
      revision: true,

      publishedVersionId: true,

      publishedVersion: {
        select: {
          id: true,
          assessmentId: true,
          sealedAt: true,
        },
      },

      versions: {
        where: {
          sealedAt: null,
        },

        orderBy: [{ number: "desc" }, { id: "asc" }],

        take: 2,

        select: publicationVersionSelect,
      },
    },
  });

  if (!assessment) {
    return null;
  }

  // Academic hierarchy verification.

  const level = assessment.levelId
    ? await tx.courseLevel.findUnique({
        where: {
          id: assessment.levelId,
        },
        select: {
          courseId: true,
        },
      })
    : null;

  const unit = assessment.unitId
    ? await tx.courseUnit.findUnique({
        where: {
          id: assessment.unitId,
        },
        select: {
          levelId: true,
        },
      })
    : null;

  const hierarchyMatches =
    level !== null &&
    unit !== null &&
    level.courseId === assessment.courseId &&
    unit.levelId === assessment.levelId;

  // Published version consistency.

  let publishedVersionMatches = true;

  if (assessment.status === "DRAFT") {
    publishedVersionMatches =
      assessment.publishedVersionId === null &&
      assessment.publishedVersion === null;
  }

  if (assessment.status === "PUBLISHED") {
    const published = assessment.publishedVersion;

    publishedVersionMatches =
      published !== null &&
      published.id === assessment.publishedVersionId &&
      published.assessmentId === assessment.id &&
      published.sealedAt !== null;
  }

  // Map stored drafts to the academic validation model.

  const drafts: PublicationCandidate["drafts"] = [];

  for (const version of assessment.versions) {
    const attemptCount = await tx.assessmentAttempt.count({
      where: {
        versionId: version.id,
      },
    });

    drafts.push({
      id: version.id,
      sealedAt: version.sealedAt,
      algorithm: version.algorithm,

      title: version.title,
      instructions: version.instructions,

      passMark: version.passMark.toString(),
      maxAttempts: version.maxAttempts,

      opensAt: version.opensAt,
      closesAt: version.closesAt,
      releaseAt: version.releaseAt,
      solutionPolicy: version.solutionPolicy,

      attemptCount,

      questions: version.questions.map((question) => ({
        id: question.id,
        type: question.type,
        position: question.position,
        prompt: question.prompt,
        feedback: question.feedback,

        weight: question.weight.toString(),
        rubric: question.rubric,

        mediaId: question.mediaId,
        mediaSnapshot: question.mediaSnapshot,

        pairCount: question._count.pairs,

        options: question.options.map((option) => ({
          id: option.id,
          position: option.position,
          label: option.label,
        })),
      })),
    });
  }

  return {
    candidate: {
      id: assessment.id,
      courseId: assessment.courseId,
      levelId: assessment.levelId,
      unitId: assessment.unitId,

      scope: assessment.scope,
      status: assessment.status,
      retention: assessment.retention,
      revision: assessment.revision,

      drafts,
    },

    integrity: {
      hierarchyMatches,
      publishedVersionMatches,
    },
  };
}

export const assessmentRepository = {
  replaceDraft,

  editor(id: string) {
    return readOnly(async (tx) => {
      return tx.assessment.findUnique({
        where: { id },

        select: {
          id: true,
          courseId: true,
          levelId: true,
          unitId: true,
          scope: true,
          status: true,
          revision: true,
          retention: true,
          createdAt: true,
          publishedVersionId: true,

          publishedVersion: {
            select: versionConfig,
          },

          versions: {
            where: {
              sealedAt: null,
            },

            orderBy: {
              number: "desc",
            },

            take: 1,

            select: editorVersionSelect,
          },
        },
      });
    }, "RepeatableRead");
  },

  preview(id: string) {
    return readOnly(async (tx) => {
      return tx.assessment.findUnique({
        where: { id },

        select: {
          id: true,
          courseId: true,
          levelId: true,
          unitId: true,
          scope: true,
          status: true,
          revision: true,

          versions: {
            where: {
              sealedAt: null,
            },

            orderBy: {
              number: "desc",
            },

            take: 1,

            select: previewVersionSelect,
          },
        },
      });
    }, "RepeatableRead");
  },

  validation(id: string) {
    return readOnly((tx) => readPublicationCandidate(tx, id), "RepeatableRead");
  },

  create(courseId: string, actorId: string, input: CreateAssessmentInput) {
    return prisma.$transaction(
      async (tx) => {
        // Hold actor and hierarchy stable until commit, including soft-delete and parent changes.
        const actor = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id=${actorId}::uuid AND role='ADMIN' AND status='ACTIVE' FOR SHARE
      `;
        if (!actor.length)
          throw new AppError(
            403,
            "INSUFFICIENT_PERMISSIONS",
            "La cuenta no está autorizada.",
          );
        const course = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM courses WHERE id=${courseId}::uuid AND deleted_at IS NULL FOR SHARE
      `;
        if (!course.length)
          throw new AppError(404, "COURSE_NOT_FOUND", "El curso no existe.");
        const level = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM course_levels WHERE id=${input.levelId}::uuid
          AND course_id=${courseId}::uuid AND deleted_at IS NULL FOR SHARE
      `;
        if (!level.length)
          throw new AppError(
            404,
            "LEVEL_NOT_FOUND",
            "El nivel no está disponible en este curso.",
          );
        const unit = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM course_units WHERE id=${input.unitId}::uuid
          AND level_id=${input.levelId}::uuid AND deleted_at IS NULL FOR SHARE
      `;
        if (!unit.length)
          throw new AppError(
            404,
            "UNIT_NOT_FOUND",
            "La unidad no está disponible en este nivel.",
          );
        const assessment = await tx.assessment.create({
          data: {
            courseId,
            levelId: input.levelId,
            unitId: input.unitId,
            authorId: actorId,
            scope: "UNIT",
            status: "DRAFT",
            retention: "HIGHEST",
            revision: 1,
            publishedVersionId: null,
          },
          select: {
            id: true,
            courseId: true,
            levelId: true,
            unitId: true,
            scope: true,
            status: true,
            retention: true,
            revision: true,
            publishedVersionId: true,
            createdAt: true,
          },
        });
        const draftVersion = await tx.assessmentVersion.create({
          data: {
            assessmentId: assessment.id,
            number: 1,
            title: input.title,
            instructions: input.instructions,
            passMark: "70.00",
            maxAttempts: 2,
            solutionPolicy: input.solutionPolicy,
            opensAt: input.opensAt,
            closesAt: input.closesAt,
            releaseAt: input.releaseAt,
            algorithm: "official-v1",
            sealedAt: null,
          },
          select: versionConfig,
        });
        await tx.auditLog.create({
          data: {
            actorUserId: actorId,
            action: "ASSESSMENT_CREATED",
            entityType: "Assessment",
            entityId: assessment.id,
            newValues: {
              courseId,
              levelId: input.levelId,
              unitId: input.unitId,
              draftVersionId: draftVersion.id,
              scope: "UNIT",
              status: "DRAFT",
              revision: 1,
              retention: "HIGHEST",
              passMark: "70.00",
              maxAttempts: 2,
            },
          },
          select: { id: true },
        });
        return { ...assessment, draftVersionId: draftVersion.id, draftVersion };
      },
      { isolationLevel: "ReadCommitted" },
    );
  },
  list(courseId: string, query: AssessmentListQuery) {
    return readOnly(async (tx) => {
      const course = await tx.course.findFirst({
        where: { id: courseId, deletedAt: null },
        select: { id: true },
      });
      if (!course) return null;
      const where = {
        courseId,
        ...(query.status ? { status: query.status } : {}),
      };
      const totalItems = await tx.assessment.count({ where });
      const rows = await tx.assessment.findMany({
        where,
        select: assessmentListSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows, totalItems };
    });
  },
  detail(id: string, query: AssessmentDetailQuery) {
    return readOnly(async (tx) => {
      const assessment = await tx.assessment.findUnique({
        where: { id },
        select: {
          id: true,
          courseId: true,
          levelId: true,
          unitId: true,
          scope: true,
          status: true,
          revision: true,
          retention: true,
          createdAt: true,
          publishedVersion: { select: versionConfig },
          versions: {
            where: { sealedAt: null },
            take: 1,
            select: versionConfig,
          },
        },
      });
      if (!assessment) return null;
      const where = { assessmentId: id, sealedAt: { not: null } };
      const totalItems = await tx.assessmentVersion.count({ where });
      const publishedVersions = await tx.assessmentVersion.findMany({
        where,
        select: versionConfig,
        orderBy: [{ number: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { assessment, publishedVersions, totalItems };
    });
  },
};
