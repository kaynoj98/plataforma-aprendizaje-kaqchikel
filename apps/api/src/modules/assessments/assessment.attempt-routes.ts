import express, { Router, type RequestHandler } from "express";
import cookieParser from "cookie-parser";
import { Role } from "../../generated/prisma/client.js";
import { AppError } from "../../errors/app-error.js";
import { authenticate } from "../../middlewares/authenticate.js";
import { authorize } from "../../middlewares/authorize.js";
import { validateParams } from "../../middlewares/validate-params.js";
import { validateQuery } from "../../middlewares/validate-query.js";
import { validateBody } from "../../middlewares/validate-body.js";
import { notFoundHandler } from "../../middlewares/not-found.js";
import { officialAssessmentsEnabled } from "./assessment.config.js";
import { requireAssessmentOrigin } from "./assessment.csrf.js";
import {
  startAssessmentAttempt,
  getAssessmentAttempt,
} from "./assessment.attempt-controller.js";
import {
  attemptAssessmentParamsSchema,
  attemptIdParamsSchema,
  attemptQuerySchema,
  startAttemptBodySchema,
  attemptReadBodySchema,
} from "./assessment.attempt-schema.js";

// Identificar las rutas sin capturar ni decodificar
// automáticamente los parámetros en Express.

const START_PATH = /^\/assessments\/[^/]+\/attempts\/?$/i;
const DETAIL_PATH = /^\/assessment-attempts\/[^/]+\/?$/i;

// La decodificación se realiza únicamente después
// de comprobar la sesión y los permisos.

const decodeAttemptParams: RequestHandler = (req, _res, next) => {
  const rawId = req.path.split("/")[2];

  if (!rawId) {
    next(
      new AppError(
        400,
        "VALIDATION_ERROR",
        "Los parámetros de la ruta no son válidos.",
        [
          {
            field: "id",
            message: "El identificador de la ruta no es válido.",
          },
        ],
      ),
    );
    return;
  }

  let id: string;

  try {
    id = decodeURIComponent(rawId);
  } catch {
    next(
      new AppError(
        400,
        "VALIDATION_ERROR",
        "Los parámetros de la ruta no son válidos.",
        [
          {
            field: "id",
            message: "El identificador de la ruta no es válido.",
          },
        ],
      ),
    );

    return;
  }
  req.params = { id };
  next();
};

// Todas las respuestas de los endpoints habilitados
// deben impedir almacenamiento en cachés compartidas.

const privateResponse: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");

  next();
};

function invalidTransportBody(): AppError {
  return new AppError(
    400,
    "VALIDATION_ERROR",
    "El cuerpo de la solicitud no contiene JSON válido.",
    [
      {
        field: "body",
        message: "El cuerpo de la solicitud no es válido.",
      },
    ],
  );
}

// Procesamiento exclusivo del transporte de intentos.
// No utilizar el parser global antes de estos endpoints.

const jsonParser = express.json({
  limit: "1mb",
  strict: false,
  inflate: false,
});

const parseAttemptJson: RequestHandler = (req, res, next) => {
  const contentLength = req.get("Content-Length");

  const hasFramedBody =
    req.get("Transfer-Encoding") !== undefined ||
    (contentLength !== undefined && Number(contentLength) > 0);

  if (hasFramedBody && !req.is("application/json")) {
    next(invalidTransportBody());
    return;
  }

  jsonParser(req, res, (error?: unknown) => {
    if (error !== undefined && error !== null) {
      // No propagar el mensaje técnico, cuerpo,
      // stack ni detalles internos del parser.
      next(invalidTransportBody());
      return;
    }

    next();
  });
};

export function createAssessmentAttemptRouter(
  config: NodeJS.ProcessEnv = process.env,
) {
  const router = Router();

  if (!officialAssessmentsEnabled(config)) {
    // Respuestas genéricas de ruta inexistente.
    // No registrar los handlers funcionales,
    // autenticar ni consultar evaluaciones.
    router.post(START_PATH, notFoundHandler);
    router.get(DETAIL_PATH, notFoundHandler);

    return router;
  }

  router.post(
    START_PATH,
    privateResponse,
    requireAssessmentOrigin,
    cookieParser(),
    authenticate,
    authorize(Role.USER),
    decodeAttemptParams,
    validateParams(attemptAssessmentParamsSchema),
    validateQuery(attemptQuerySchema),
    parseAttemptJson,
    validateBody(startAttemptBodySchema),
    startAssessmentAttempt,
  );

  // Express puede asociar HEAD automáticamente a GET.
  // Evitar ejecutar una consulta académica por HEAD.
  router.head(DETAIL_PATH, notFoundHandler);

  router.get(
    DETAIL_PATH,
    privateResponse,
    cookieParser(),
    authenticate,
    authorize(Role.USER),
    decodeAttemptParams,
    validateParams(attemptIdParamsSchema),
    validateQuery(attemptQuerySchema),
    parseAttemptJson,
    validateBody(attemptReadBodySchema),
    getAssessmentAttempt,
  );

  return router;
}
