import { Router, type RequestHandler } from "express";

import { Role } from "../../generated/prisma/client.js";

import { authenticate } from "../../middlewares/authenticate.js";

import { authorize } from "../../middlewares/authorize.js";

import { validateParams } from "../../middlewares/validate-params.js";

import { validateQuery } from "../../middlewares/validate-query.js";

import { officialAssessmentsEnabled } from "./assessment.config.js";

import {
  listStudentAssessments,
  getStudentAssessment,
} from "./assessment.student-controller.js";

import {
  studentCourseParamsSchema,
  studentAssessmentParamsSchema,
  studentAssessmentListQuerySchema,
  studentAssessmentDetailQuerySchema,
} from "./assessment.student-schema.js";

export function createStudentAssessmentRouter(
  config: NodeJS.ProcessEnv = process.env,
) {
  const router = Router();

  // Mantener el aislamiento del módulo oficial.
  if (!officialAssessmentsEnabled(config)) {
    return router;
  }

  const privateResponse: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");

    next();
  };

  router.get(
    "/courses/:courseId/assessments",

    privateResponse,

    authenticate,

    authorize(Role.USER),

    validateParams(studentCourseParamsSchema),

    validateQuery(studentAssessmentListQuerySchema),

    listStudentAssessments,
  );

  router.get(
    "/assessments/:id",

    privateResponse,

    authenticate,

    authorize(Role.USER),

    validateParams(studentAssessmentParamsSchema),

    validateQuery(studentAssessmentDetailQuerySchema),

    getStudentAssessment,
  );

  return router;
}
