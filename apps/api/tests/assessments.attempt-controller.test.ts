import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Request, Response } from "express";

import { AppError } from "../src/errors/app-error.js";

import type {
  AttemptConditionsDto,
  ResolvableAttemptIdentityDto,
  StartAttemptDataDto,
  ReplayAttemptDataDto,
  AttemptDetailDataDto,
} from "../src/modules/assessments/assessment.attempt-dto.js";

// ====================================================
// AISLAMIENTO
// ====================================================

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  detail: vi.fn(),
}));

vi.mock("../src/modules/assessments/assessment.attempt-service.js", () => ({
  assessmentAttemptService: {
    start: mocks.start,
    detail: mocks.detail,
  },
}));

vi.mock("../src/lib/prisma.js", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: El controlador no debe inicializar Prisma.",
  );
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no está permitido en D2.5.4.",
  );
});

import {
  startAssessmentAttempt,
  getAssessmentAttempt,
} from "../src/modules/assessments/assessment.attempt-controller.js";

beforeEach(() => {
  vi.resetAllMocks();
});

// ====================================================
// DATOS SINTÉTICOS
// ====================================================

const ids = {
  assessment: "44444444-4444-4444-8444-444444444444",
  attempt: "11111111-1111-4111-8111-111111111111",
  version: "77777777-7777-4777-8777-777777777777",
  request: "88888888-8888-4888-8888-888888888888",
  user: "99999999-9999-4999-8999-999999999999",
  other: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  question: "22222222-2222-4222-8222-222222222222",
};

const version: AttemptConditionsDto = {
  id: ids.version,
  number: 1,
  title: "Saludos básicos",
  instructions: "Selecciona la respuesta correcta.",
  passMark: "70.00",
  maxAttempts: 2,
  opensAt: null,
  closesAt: null,
  solutionPolicy: "NEVER",
  releaseAt: null,
};

const attempt: ResolvableAttemptIdentityDto = {
  id: ids.attempt,
  assessmentId: ids.assessment,
  versionId: ids.version,
  number: 1,
  revision: 1,
  state: "OPEN",
  effectiveState: "OPEN",
  contentStatus: "RESOLVABLE",
  canResume: true,
  startedAt: "2026-11-30T15:30:00.000Z",
  expiresAt: "2026-11-30T17:00:00.000Z",
};

const serverNow = "2026-11-30T16:00:00.000Z";

const created: StartAttemptDataDto = {
  outcome: "CREATED",
  attempt,
  version,
  serverNow,
};

const replayed: ReplayAttemptDataDto = {
  outcome: "REPLAYED",
  attempt,
  version,
  serverNow,
};

const resolvableDetail: AttemptDetailDataDto = {
  attempt,
  version,
  serverNow,
  questions: [
    {
      id: ids.question,
      type: "MULTIPLE_CHOICE",
      prompt: "¿Ütz awäch?",
      options: [
        { key: "c1", label: "Ütz" },
        { key: "c2", label: "Matyöx" },
      ],
    },
  ],
  responses: [
    {
      questionId: ids.question,
      answer: {
        optionKey: "c1",
      },
    },
  ],
};

const closedDetail: AttemptDetailDataDto = {
  attempt: {
    ...attempt,
    state: "SUBMITTED",
    effectiveState: "SUBMITTED",
    contentStatus: "CLOSED",
    canResume: false,
    revision: 2,
  },
  version,
  serverNow,
  questions: null,
  responses: null,
};

// ====================================================
// REQUEST Y RESPONSE SIMULADOS
// ====================================================

function makeRequest(id: string, authenticated = true): Request {
  return {
    auth: authenticated
      ? {
          user: {
            id: ids.user,
            role: "USER",
            status: "ACTIVE",
          },
        }
      : undefined,

    // El controlador debe utilizar validatedParams.
    params: {
      id: ids.other,
    },

    validatedParams: {
      id,
    },

    body: {
      requestId: ids.request,
    },
  } as unknown as Request;
}

function makeResponse() {
  const status = vi.fn();
  const json = vi.fn();

  const response = {
    status,
    json,
  };

  status.mockReturnValue(response);

  return {
    res: response as unknown as Response,
    status,
    json,
    next: vi.fn(),
  };
}

// ====================================================
// CONTROLADOR POST
// ====================================================

describe("D2.5.4 - Controlador POST", () => {
  it.each([
    { data: created, expectedStatus: 201 },
    { data: replayed, expectedStatus: 200 },
  ])("devuelve HTTP $expectedStatus", async ({ data, expectedStatus }) => {
    mocks.start.mockResolvedValue(data);

    const req = makeRequest(ids.assessment);
    const { res, status, json, next } = makeResponse();

    await startAssessmentAttempt(req, res, next);

    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      ids.assessment,
      ids.user,
      ids.request,
    );

    expect(status).toHaveBeenCalledExactlyOnceWith(expectedStatus);

    expect(json).toHaveBeenCalledExactlyOnceWith({
      success: true,
      data,
    });

    expect(mocks.detail).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rechaza solicitudes sin contexto de sesión", async () => {
    const req = makeRequest(ids.assessment, false);

    const { res, status, json, next } = makeResponse();

    await expect(startAssessmentAttempt(req, res, next)).rejects.toMatchObject({
      statusCode: 401,
      code: "AUTHENTICATION_REQUIRED",
    });

    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.detail).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it("propaga el conflicto público del servicio", async () => {
    const error = new AppError(
      409,
      "ATTEMPT_ALREADY_OPEN",
      "Ya tienes un intento abierto.",
      {
        attemptId: ids.attempt,
      },
    );

    mocks.start.mockRejectedValue(error);

    const req = makeRequest(ids.assessment);
    const { res, status, json, next } = makeResponse();

    await expect(startAssessmentAttempt(req, res, next)).rejects.toBe(error);

    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.detail).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });
});

// ====================================================
// CONTROLADOR GET
// ====================================================

describe("D2.5.4 - Controlador GET", () => {
  it.each([
    {
      name: "intento resoluble",
      data: resolvableDetail,
    },
    {
      name: "intento cerrado",
      data: closedDetail,
    },
  ])("devuelve HTTP 200 para $name", async ({ data }) => {
    mocks.detail.mockResolvedValue(data);

    const req = makeRequest(ids.attempt);
    const { res, status, json, next } = makeResponse();

    await getAssessmentAttempt(req, res, next);

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);

    expect(status).toHaveBeenCalledExactlyOnceWith(200);

    expect(json).toHaveBeenCalledExactlyOnceWith({
      success: true,
      data,
    });

    expect(mocks.start).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rechaza consultas sin contexto de sesión", async () => {
    const req = makeRequest(ids.attempt, false);

    const { res, status, json, next } = makeResponse();

    await expect(getAssessmentAttempt(req, res, next)).rejects.toMatchObject({
      statusCode: 401,
      code: "AUTHENTICATION_REQUIRED",
    });

    expect(mocks.detail).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it("propaga el 404 público del servicio", async () => {
    const error = new AppError(
      404,
      "ASSESSMENT_ATTEMPT_NOT_FOUND",
      "El intento no está disponible.",
    );

    mocks.detail.mockRejectedValue(error);

    const req = makeRequest(ids.attempt);
    const { res, status, json, next } = makeResponse();

    await expect(getAssessmentAttempt(req, res, next)).rejects.toBe(error);

    expect(mocks.detail).toHaveBeenCalledTimes(1);
    expect(mocks.start).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });
});
