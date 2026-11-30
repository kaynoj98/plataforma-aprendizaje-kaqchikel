import type { RequestHandler } from "express";

import { AppError } from "../../errors/app-error.js";

import { studentAssessmentService } from "./assessment.student-service.js";

import type { StudentAssessmentListQuery } from "./assessment.student-schema.js";

export const listStudentAssessments: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  }

  const { courseId } = req.validatedParams as {
    courseId: string;
  };

  const query = req.validatedQuery as StudentAssessmentListQuery;

  const result = await studentAssessmentService.list(
    courseId,
    req.auth.user.id,
    query,
  );

  res.status(200).json({
    success: true,
    data: result,
  });
};

export const getStudentAssessment: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "Debes iniciar sesión.");
  }

  const { id } = req.validatedParams as {
    id: string;
  };

  const result = await studentAssessmentService.detail(id, req.auth.user.id);

  res.status(200).json({
    success: true,
    data: result,
  });
};
