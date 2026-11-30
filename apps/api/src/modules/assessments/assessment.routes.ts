import { Router, type RequestHandler } from "express";
import { archiveAssessmentSchema, archiveAssessmentQuerySchema } from "./assessment.archive-schema.js";
import { Role } from "../../generated/prisma/client.js";
import { authenticate } from "../../middlewares/authenticate.js";
import { authorize } from "../../middlewares/authorize.js";
import { validateParams } from "../../middlewares/validate-params.js";
import { validateQuery } from "../../middlewares/validate-query.js";
import { validateBody } from "../../middlewares/validate-body.js";
import { requireAssessmentOrigin } from "./assessment.csrf.js";
import { officialAssessmentsEnabled } from "./assessment.config.js";
import {
  createAssessment,
  getAssessment,
  getAssessmentEditor,
  getAssessmentPreview,
  listAssessments,
  replaceAssessmentDraft,
  getAssessmentValidation,
  publishOfficialAssessment,
  archiveOfficialAssessment,
} from "./assessment.controller.js";
import { editDraftSchema } from "./assessment.draft-schema.js";
import {
  assessmentIdParamsSchema,
  assessmentDetailQuerySchema,
  assessmentEditorQuerySchema,
  assessmentPreviewQuerySchema,
  assessmentListQuerySchema,
  courseIdParamsSchema,
  createAssessmentSchema,
  assessmentValidationQuerySchema,
} from "./assessment.schemas.js";
import { publishAssessmentSchema } from "./assessment.publish-schema.js";
import { createAssessmentVersion } from "./assessment.controller.js";
import {
  createAssessmentVersionSchema,
  createAssessmentVersionQuerySchema,
} from "./assessment.version-schema.js";

export function createAdminAssessmentRouter(
  config: NodeJS.ProcessEnv = process.env,
) {
  const router = Router();
  if (!officialAssessmentsEnabled(config)) return router;
  const privateResponse: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  };
  router.get(
    "/courses/:courseId/assessments",
    privateResponse,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(courseIdParamsSchema),
    validateQuery(assessmentListQuerySchema),
    listAssessments,
  );
  router.get(
    "/assessments/:id/editor",
    privateResponse,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(assessmentEditorQuerySchema),
    getAssessmentEditor,
  );
  router.get(
    "/assessments/:id/preview",
    privateResponse,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(assessmentPreviewQuerySchema),
    getAssessmentPreview,
  );
  router.get(
    "/assessments/:id/validation",
    privateResponse,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(assessmentValidationQuerySchema),
    getAssessmentValidation,
  );
  router.get(
    "/assessments/:id",
    privateResponse,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(assessmentDetailQuerySchema),
    getAssessment,
  );
  // Check Origin before session validation: a cross-site request must not even revoke a session.
  router.post(
    "/courses/:courseId/assessments",
    privateResponse,
    requireAssessmentOrigin,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(courseIdParamsSchema),
    validateBody(createAssessmentSchema),
    createAssessment,
  );
  router.put(
    "/assessments/:id/draft",
    privateResponse,
    requireAssessmentOrigin,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateBody(editDraftSchema),
    replaceAssessmentDraft,
  );
  router.post(
    "/assessments/:id/publish",
    privateResponse,
    requireAssessmentOrigin,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(assessmentValidationQuerySchema),
    validateBody(publishAssessmentSchema),
    publishOfficialAssessment,
  );
  router.post(
    "/assessments/:id/versions",
    privateResponse,
    requireAssessmentOrigin,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(createAssessmentVersionQuerySchema),
    validateBody(createAssessmentVersionSchema),
    createAssessmentVersion,
  );
  router.post(
    "/assessments/:id/archive",
    privateResponse,
    requireAssessmentOrigin,
    authenticate,
    authorize(Role.ADMIN),
    validateParams(assessmentIdParamsSchema),
    validateQuery(archiveAssessmentQuerySchema),
    validateBody(archiveAssessmentSchema),
    archiveOfficialAssessment,
  );
  return router;
}
