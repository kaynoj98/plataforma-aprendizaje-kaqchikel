import { AppError } from "../../errors/app-error.js";

import {
  assessmentAttemptRepository,
  classifyAttemptInfrastructureFailure,
} from "./assessment.attempt-repository.js";

import type { AttemptStartRepositoryResult } from "./assessment.attempt-repository.js";

import { assessmentAttemptReadRepository } from "./assessment.attempt-read-repository.js";

import { canonicalAttemptUuid } from "./assessment.attempt-policy.js";

import type {
  AttemptDetailDataDto,
  StartOrReplayAttemptDataDto,
} from "./assessment.attempt-dto.js";

type AttemptOperation = "START" | "READ";

type StartRejection = Extract<AttemptStartRepositoryResult, { kind: "REJECT" }>;

type OrdinaryStartRejectionCode = Exclude<
  StartRejection["code"],
  "ATTEMPT_ALREADY_OPEN"
>;

const START_REJECTION_ERRORS = {
  ASSESSMENT_NOT_FOUND: {
    status: 404,
    message: "La evaluación no está disponible.",
  },

  ATTEMPT_REQUEST_CONFLICT: {
    status: 409,
    message: "La clave de inicio ya está asociada a otra evaluación.",
  },

  ASSESSMENT_NOT_YET_OPEN: {
    status: 409,
    message: "La evaluación todavía no está disponible para iniciar.",
  },

  ASSESSMENT_CLOSED: {
    status: 409,
    message: "El período disponible para iniciar la evaluación ha finalizado.",
  },

  ASSESSMENT_ATTEMPTS_EXHAUSTED: {
    status: 409,
    message:
      "Has utilizado todas las oportunidades disponibles para esta evaluación.",
  },

  ASSESSMENT_CONTENT_UNSUPPORTED: {
    status: 409,
    message:
      "El contenido de la evaluación no es compatible con esta modalidad.",
  },
} as const satisfies Record<
  OrdinaryStartRejectionCode,
  {
    status: number;
    message: string;
  }
>;

function startRejectionError(rejection: StartRejection): AppError {
  if (rejection.code === "ATTEMPT_ALREADY_OPEN") {
    return new AppError(
      409,
      "ATTEMPT_ALREADY_OPEN",
      "Ya tienes un intento abierto para esta evaluación.",
      {
        attemptId: canonicalAttemptUuid(rejection.attemptId),
      },
    );
  }

  const error = START_REJECTION_ERRORS[rejection.code];

  return new AppError(error.status, rejection.code, error.message);
}

function temporaryUnavailableError(operation: AttemptOperation): AppError {
  const message =
    operation === "START"
      ? "El servicio de intentos no está disponible temporalmente. Si repites la solicitud, utiliza la misma clave de inicio."
      : "El servicio de intentos no está disponible temporalmente. Intenta consultar nuevamente.";

  return new AppError(
    503,
    "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
    message,
  );
}

function unexpectedRepositoryError(operation: AttemptOperation): AppError {
  if (operation === "START") {
    return new AppError(
      500,
      "ASSESSMENT_ATTEMPT_START_FAILED",
      "No fue posible completar el inicio del intento.",
    );
  }

  return new AppError(
    500,
    "ASSESSMENT_ATTEMPT_READ_FAILED",
    "No fue posible consultar el intento.",
  );
}

function sanitizeRepositoryError(
  error: unknown,
  operation: AttemptOperation,
): AppError {
  if (error instanceof AppError) {
    if (
      error.statusCode === 500 &&
      error.code === "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED"
    ) {
      return new AppError(
        500,
        "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
        "No fue posible verificar la integridad del intento.",
      );
    }

    if (
      error.statusCode === 503 &&
      error.code === "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE"
    ) {
      return temporaryUnavailableError(operation);
    }

    if (operation === "START") {
      if (
        error.statusCode === 403 &&
        error.code === "INSUFFICIENT_PERMISSIONS"
      ) {
        return new AppError(
          403,
          "INSUFFICIENT_PERMISSIONS",
          "No tienes permisos para realizar esta acción.",
        );
      }

      if (error.statusCode === 409 && error.code === "ATTEMPT_START_CONFLICT") {
        return new AppError(
          409,
          "ATTEMPT_START_CONFLICT",
          "No fue posible confirmar el inicio del intento debido a un conflicto. Conserva la clave original.",
        );
      }
    }

    // No propagar códigos, mensajes ni detalles
    // desconocidos provenientes de los repositorios.
    return unexpectedRepositoryError(operation);
  }

  const classification = classifyAttemptInfrastructureFailure(error);

  if (classification === "TEMPORARY") {
    return temporaryUnavailableError(operation);
  }

  return unexpectedRepositoryError(operation);
}

async function safelyAccessRepository<T>(
  operation: AttemptOperation,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw sanitizeRepositoryError(error, operation);
  }
}

export const assessmentAttemptService = {
  async start(
    assessmentId: string,
    userId: string,
    requestId: string,
  ): Promise<StartOrReplayAttemptDataDto> {
    const result = await safelyAccessRepository("START", () =>
      assessmentAttemptRepository.start(assessmentId, userId, requestId),
    );

    if (result.kind === "SUCCESS") {
      return result.data;
    }

    throw startRejectionError(result);
  },

  async detail(
    attemptId: string,
    userId: string,
  ): Promise<AttemptDetailDataDto> {
    const result = await safelyAccessRepository("READ", () =>
      assessmentAttemptReadRepository.detail(attemptId, userId),
    );

    if (result === null) {
      throw new AppError(
        404,
        "ASSESSMENT_ATTEMPT_NOT_FOUND",
        "El intento no está disponible.",
      );
    }

    return result;
  },
};
