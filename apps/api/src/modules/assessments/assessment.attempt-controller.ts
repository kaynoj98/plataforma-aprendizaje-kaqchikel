import type { RequestHandler } from "express";

import { AppError } from "../../errors/app-error.js";

import { assessmentAttemptService } from "./assessment.attempt-service.js";

import type {
  AttemptIdParams,
  StartAttemptInput,
} from "./assessment.attempt-schema.js";

import type {
  StartAttemptResponseDto,
  ReplayAttemptResponseDto,
  AttemptDetailResponseDto,
} from "./assessment.attempt-dto.js";

export const startAssessmentAttempt: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Debes iniciar sesión para acceder a este recurso.",
    );
  }

  const { id } = req.validatedParams as AttemptIdParams;

  const { requestId } = req.body as StartAttemptInput;

  const result = await assessmentAttemptService.start(
    id,
    req.auth.user.id,
    requestId,
  );

  if (result.outcome === "CREATED") {
    const response: StartAttemptResponseDto = {
      success: true,
      data: result,
    };

    res.status(201).json(response);
    return;
  }

  const response: ReplayAttemptResponseDto = {
    success: true,
    data: result,
  };

  res.status(200).json(response);
};

export const getAssessmentAttempt: RequestHandler = async (req, res) => {
  if (!req.auth) {
    throw new AppError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Debes iniciar sesión para acceder a este recurso.",
    );
  }

  const { id } = req.validatedParams as AttemptIdParams;

  const result = await assessmentAttemptService.detail(id, req.auth.user.id);

  const response: AttemptDetailResponseDto = {
    success: true,
    data: result,
  };

  res.status(200).json(response);
};
