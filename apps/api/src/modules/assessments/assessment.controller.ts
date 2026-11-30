import type { RequestHandler } from "express";
import type { ArchiveAssessmentInput } from "./assessment.archive-schema.js";
import type { CourseIdParams } from "../courses/course.schemas.js";
import type {
  AssessmentDetailQuery,
  AssessmentListQuery,
  CreateAssessmentInput,
} from "./assessment.schemas.js";
import { AppError } from "../../errors/app-error.js";
import { assessmentService } from "./assessment.service.js";
import type { EditDraftInput } from "./assessment.draft-schema.js";
import type { PublishAssessmentInput } from "./assessment.publish-schema.js";
import type { CreateAssessmentVersionInput } from "./assessment.version-schema.js";

export const replaceAssessmentDraft: RequestHandler = async (req, res) => {
  if (!req.auth)
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  const { id } = req.validatedParams as { id: string };
  const result = await assessmentService.replaceDraft(
    id,
    req.auth.user.id,
    req.body as EditDraftInput,
  );
  res.json({ success: true, data: result });
};

export const archiveOfficialAssessment: RequestHandler = async (req, res) => {
  if (!req.auth)
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  const { id } = req.validatedParams as { id: string };
  const result = await assessmentService.archive(id, req.auth.user.id, req.body as ArchiveAssessmentInput);
  res.status(200).json({ success: true, data: result });
};

export const createAssessment: RequestHandler = async (req, res) => {
  if (!req.auth)
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  const { courseId } = req.validatedParams as CourseIdParams;
  const result = await assessmentService.create(
    courseId,
    req.auth.user.id,
    req.body as CreateAssessmentInput,
  );
  res.status(201).json({ success: true, data: result });
};

export const listAssessments: RequestHandler = async (req, res) => {
  const { courseId } = req.validatedParams as CourseIdParams;
  const result = await assessmentService.list(
    courseId,
    req.validatedQuery as AssessmentListQuery,
  );
  res.json({ success: true, data: result.data, pagination: result.pagination });
};
export const getAssessment: RequestHandler = async (req, res) => {
  const { id } = req.validatedParams as { id: string };
  const assessment = await assessmentService.detail(
    id,
    req.validatedQuery as AssessmentDetailQuery,
  );
  res.json({ success: true, data: { assessment } });
};

export const getAssessmentEditor: RequestHandler = async (req, res) => {
  const { id } = req.validatedParams as {
    id: string;
  };

  const assessment = await assessmentService.editor(id);

  res.status(200).json({
    success: true,
    data: {
      assessment,
    },
  });
};

export const getAssessmentPreview: RequestHandler = async (req, res) => {
  const { id } = req.validatedParams as {
    id: string;
  };

  const result = await assessmentService.preview(id);

  res.status(200).json({
    success: true,
    data: result,
  });
};

export const getAssessmentValidation: RequestHandler = async (req, res) => {
  const { id } = req.validatedParams as {
    id: string;
  };

  const result = await assessmentService.validation(id);

  res.status(200).json({
    success: true,
    data: result,
  });
};

export const publishOfficialAssessment: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  }

  const { id } = req.validatedParams as {
    id: string;
  };

  const result = await assessmentService.publish(
    id,
    req.auth.user.id,
    req.body as PublishAssessmentInput,
  );

  res.status(200).json({
    success: true,
    data: result,
  });
};

export const createAssessmentVersion: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  }

  const { id } = req.validatedParams as {
    id: string;
  };

  const result = await assessmentService.createVersion(
    id,
    req.auth.user.id,
    req.body as CreateAssessmentVersionInput,
  );

  res.status(201).json({
    success: true,
    data: result,
  });
};
