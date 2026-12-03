import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppError } from "../src/errors/app-error.js";
import type {
  AttemptConditionsDto,
  ResolvableAttemptIdentityDto,
  StartAttemptDataDto,
  ReplayAttemptDataDto,
  AttemptDetailDataDto,
} from "../src/modules/assessments/assessment.attempt-dto.js";
import type { AuthContext } from "../src/modules/auth/auth.types.js";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { gzipSync } from "node:zlib";

// ====================================================
// AISLAMIENTO
// ====================================================

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  start: vi.fn(),
  detail: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    NODE_ENV: "test",
    SESSION_DURATION_DAYS: 7,
    WEB_ORIGIN: "http://localhost:3000",
    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_REGION: "garage",
    S3_ACCESS_KEY: "disabled",
    S3_SECRET_KEY: "disabled",
    S3_BUCKET: "disabled",
    S3_FORCE_PATH_STYLE: true,
    MEDIA_MAX_UPLOAD_MB: 1,
  },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: mocks.session,
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no está permitido en D2.5.6.",
  );
});

vi.mock(
  "../src/modules/assessments/assessment.attempt-repository.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/modules/assessments/assessment.attempt-repository.js")
      >();

    return {
      ...actual,
      assessmentAttemptRepository: {
        start: mocks.start,
      },
    };
  },
);

vi.mock(
  "../src/modules/assessments/assessment.attempt-read-repository.js",
  () => ({
    assessmentAttemptReadRepository: {
      detail: mocks.detail,
    },
  }),
);

import { createAssessmentAttemptRouter } from "../src/modules/assessments/assessment.attempt-routes.js";

import { errorHandler } from "../src/middlewares/error-handler.js";

import { notFoundHandler } from "../src/middlewares/not-found.js";

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: Prisma no está correctamente simulado.",
    );
  }
});

// ====================================================
// CONFIGURACIÓN SINTÉTICA
// ====================================================

const origin = "http://localhost:3000";

const trialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const config: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: trialUrl,
  DATABASE_URL: trialUrl,
};

const ids = {
  assessment: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  attempt: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  version: "77777777-7777-4777-8777-777777777777",
  request: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  user: "99999999-9999-4999-8999-999999999999",
  other: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  question: "22222222-2222-4222-8222-222222222222",
};

const START = `/api/v1/assessments/${ids.assessment}/attempts`;

const DETAIL = `/api/v1/assessment-attempts/${ids.attempt}`;

const PRIVATE_MARKER = "PRIVATE_SYNTHETIC_SECRET";

const now = new Date("2026-11-30T16:00:00.000Z");

function makeAuth(
  role: "USER" | "ADMIN" = "USER",
  profileType: "STUDENT" | "TEACHER" | "OTHER" = "STUDENT",
): AuthContext {
  return {
    sessionId: "synthetic-session",
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),

    user: {
      id: ids.user,
      firstName: "Synthetic",
      lastName: "D2",
      email: "d2@example.invalid",
      role,
      profileType,
      status: "ACTIVE",
      emailVerifiedAt: null,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    },
  };
}

// ====================================================
// FIXTURES DTO
// ====================================================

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

const serverNow = now.toISOString();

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

const resolvable: AttemptDetailDataDto = {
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

const closed: AttemptDetailDataDto = {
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

beforeEach(() => {
  vi.resetAllMocks();

  mocks.transaction.mockImplementation(() => {
    throw new Error("TEST_ISOLATION_VIOLATION: Transacción inesperada.");
  });

  mocks.session.mockImplementation(async (token: string) => {
    switch (token) {
      case "student":
        return makeAuth();

      case "teacher":
        return makeAuth("USER", "TEACHER");

      case "other":
        return makeAuth("USER", "OTHER");

      case "admin":
        return makeAuth("ADMIN", "OTHER");

      default:
        throw new AppError(401, "INVALID_SESSION", "La sesión no es válida.");
    }
  });

  mocks.start.mockResolvedValue({
    kind: "SUCCESS",
    data: created,
  });

  mocks.detail.mockResolvedValue(resolvable);
});

afterEach(() => {
  expect(mocks.transaction).not.toHaveBeenCalled();
});

// ====================================================
// APLICACIÓN EXPRESS DE PRUEBA
// ====================================================

function createApp(configuration: NodeJS.ProcessEnv = config) {
  const app = express();

  app.use("/api/v1", createAssessmentAttemptRouter(configuration));

  // Reproducir el orden de los parsers de app.ts.

  app.use(express.json({ limit: "1mb" }));

  app.use(
    express.urlencoded({
      extended: true,
      limit: "1mb",
    }),
  );

  app.use(cookieParser());

  // Ruta centinela para comprobar que el router
  // de intentos no consume solicitudes ajenas.

  app.post("/api/v1/test-only-echo", (req, res) => {
    res.status(200).json({
      success: true,
      data: req.body,
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function postAttempt(token = "student", path = START) {
  return request(createApp())
    .post(path)
    .set("Origin", origin)
    .set("Cookie", `kaqchikel_session=${token}`);
}

function getAttempt(token = "student", path = DETAIL) {
  return request(createApp())
    .get(path)
    .set("Cookie", `kaqchikel_session=${token}`);
}

function expectFailure(
  response: {
    status: number;
    headers: Record<string, unknown>;
    body: unknown;
  },
  status: number,
  code: string,
  privateCache = true,
) {
  expect(response.status).toBe(status);

  expect(response.body).toMatchObject({
    success: false,
    error: {
      code,
      message: expect.any(String),
    },
  });

  const { error } = response.body as {
    error: {
      code: string;
      message: string;
      details?: unknown;
    };
  };

  expect(error.message.length).toBeGreaterThan(0);

  if (code === "VALIDATION_ERROR") {
    const details = error.details;

    expect(Array.isArray(details)).toBe(true);

    if (!Array.isArray(details)) {
      throw new Error("VALIDATION_ERROR debe incluir detalles estructurados.");
    }

    expect(details.length).toBeGreaterThan(0);

    for (const detail of details) {
      expect(detail).toEqual({
        field: expect.any(String),
        message: expect.any(String),
      });
    }
  } else if (code === "ATTEMPT_ALREADY_OPEN") {
    expect(error.details).toEqual({
      attemptId: expect.any(String),
    });
  } else {
    expect(error).not.toHaveProperty("details");
  }

  expect(JSON.stringify(response.body)).not.toContain(PRIVATE_MARKER);

  if (privateCache) {
    expect(response.headers["cache-control"]).toBe("private, no-store");
  }
}

function expectNoRepositoryCalls() {
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.detail).not.toHaveBeenCalled();
}

// ====================================================
// RESPUESTAS EXITOSAS
// ====================================================

describe("D2.5.6.A - Respuestas exitosas", () => {
  it.each([
    { data: created, status: 201 },
    { data: replayed, status: 200 },
  ])("POST $data.outcome devuelve HTTP $status", async ({ data, status }) => {
    mocks.start.mockResolvedValue({
      kind: "SUCCESS",
      data,
    });

    const response = await postAttempt(
      "student",
      `/api/v1/assessments/${ids.assessment.toUpperCase()}/attempts`,
    ).send({
      requestId: ids.request.toUpperCase(),
    });

    expect(response.status).toBe(status);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toStrictEqual({
      success: true,
      data,
    });

    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      ids.assessment,
      ids.user,
      ids.request,
    );

    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it.each([
    { name: "resoluble", data: resolvable },
    { name: "cerrado", data: closed },
  ])("GET devuelve un intento $name", async ({ data }) => {
    mocks.detail.mockResolvedValue(data);

    const response = await getAttempt(
      "student",
      `/api/v1/assessment-attempts/${ids.attempt.toUpperCase()}`,
    );

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toStrictEqual({
      success: true,
      data,
    });

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("GET admite un objeto JSON vacío", async () => {
    const response = await getAttempt()
      .set("Content-Type", "application/json")
      .send("{}");

    expect(response.status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledTimes(1);
  });

  it.each(["teacher", "other"])(
    "permite Role.USER con perfil %s",
    async (token) => {
      const response = await postAttempt(token).send({
        requestId: ids.request,
      });

      expect(response.status).toBe(201);

      expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
        ids.assessment,
        ids.user,
        ids.request,
      );
    },
  );
});

// ====================================================
// PROTECCIÓN CSRF
// ====================================================

describe("D2.5.6.A - Protección CSRF", () => {
  it.each([
    {
      name: "Origin ausente",
      value: undefined,
      fetchSite: undefined,
    },
    {
      name: "Origin null",
      value: "null",
      fetchSite: undefined,
    },
    {
      name: "Origin ajeno",
      value: "https://example.invalid",
      fetchSite: undefined,
    },
    {
      name: "Sec-Fetch-Site cross-site",
      value: origin,
      fetchSite: "cross-site",
    },
  ])("rechaza $name antes de autenticar", async ({ value, fetchSite }) => {
    const call = request(createApp())
      .post(START)
      .set("Cookie", "kaqchikel_session=student")
      .set("Content-Type", "application/json");

    if (value !== undefined) {
      call.set("Origin", value);
    }

    if (fetchSite !== undefined) {
      call.set("Sec-Fetch-Site", fetchSite);
    }

    const response = await call.send("{");

    expectFailure(response, 403, "CSRF_ORIGIN_DENIED");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoRepositoryCalls();
  });

  it("GET no exige Origin", async () => {
    const response = await getAttempt();

    expect(response.status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledTimes(1);
  });
});

// ====================================================
// AUTENTICACIÓN Y PRECEDENCIA
// ====================================================

describe("D2.5.6.A - Autenticación y roles", () => {
  it("POST sin Origin ni sesión devuelve 403", async () => {
    const response = await request(createApp())
      .post(START)
      .send({ requestId: ids.request });

    expectFailure(response, 403, "CSRF_ORIGIN_DENIED");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoRepositoryCalls();
  });

  it("POST sin sesión precede al JSON malformado", async () => {
    const response = await request(createApp())
      .post(START)
      .set("Origin", origin)
      .set("Content-Type", "application/json")
      .send("{");

    expectFailure(response, 401, "AUTHENTICATION_REQUIRED");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoRepositoryCalls();
  });

  it("GET sin sesión devuelve 401", async () => {
    const response = await request(createApp()).get(DETAIL);

    expectFailure(response, 401, "AUTHENTICATION_REQUIRED");

    expectNoRepositoryCalls();
  });

  it("POST con sesión inválida devuelve 401", async () => {
    const response = await postAttempt("invalid").send({
      requestId: ids.request,
    });

    expectFailure(response, 401, "INVALID_SESSION");

    expectNoRepositoryCalls();
  });

  it("GET con sesión inválida devuelve 401", async () => {
    const response = await getAttempt("invalid");

    expectFailure(response, 401, "INVALID_SESSION");

    expectNoRepositoryCalls();
  });

  it("POST ADMIN precede a la validación del body", async () => {
    const response = await postAttempt("admin")
      .set("Content-Type", "application/json")
      .send("{");

    expectFailure(response, 403, "INSUFFICIENT_PERMISSIONS");

    expectNoRepositoryCalls();
  });

  it("GET ADMIN devuelve 403", async () => {
    const response = await getAttempt("admin");

    expectFailure(response, 403, "INSUFFICIENT_PERMISSIONS");

    expectNoRepositoryCalls();
  });
});

// ====================================================
// VALIDACIÓN POST
// ====================================================

describe("D2.5.6.A - Validación POST", () => {
  const cases = [
    { name: "objeto vacío", body: "{}" },
    { name: "null", body: "null" },
    { name: "array", body: "[]" },
    { name: "número", body: "123" },
    { name: "JSON malformado", body: "{" },
    {
      name: "requestId inválido",
      body: JSON.stringify({
        requestId: "invalid",
      }),
    },
    {
      name: "requestId numérico",
      body: JSON.stringify({
        requestId: 123,
      }),
    },
    {
      name: "actor proporcionado por el cliente",
      body: JSON.stringify({
        requestId: ids.request,
        userId: ids.other,
      }),
    },
    {
      name: "versión proporcionada por el cliente",
      body: JSON.stringify({
        requestId: ids.request,
        versionId: ids.version,
      }),
    },
  ];

  it.each(cases)("rechaza $name", async ({ body }) => {
    const response = await postAttempt()
      .set("Content-Type", "application/json")
      .send(body);

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza POST sin cuerpo", async () => {
    const response = await postAttempt();

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza formularios URL-encoded", async () => {
    const response = await postAttempt()
      .type("form")
      .send({ requestId: ids.request });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza texto plano", async () => {
    const response = await postAttempt()
      .set("Content-Type", "text/plain")
      .send(PRIVATE_MARKER);

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza parámetros adicionales de query", async () => {
    const response = await postAttempt(
      "student",
      `${START}?userId=${ids.other}`,
    ).send({ requestId: ids.request });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza un UUID de evaluación inválido", async () => {
    const response = await postAttempt(
      "student",
      "/api/v1/assessments/invalid/attempts",
    ).send({ requestId: ids.request });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });
});

// ====================================================
// VALIDACIÓN GET
// ====================================================

describe("D2.5.6.A - Validación GET", () => {
  it.each([
    "null",
    "[]",
    "123",
    "{",
    JSON.stringify({
      userId: ids.other,
    }),
    JSON.stringify({
      requestId: ids.request,
    }),
  ])("rechaza cuerpo JSON con contenido: %s", async (body) => {
    const response = await getAttempt()
      .set("Content-Type", "application/json")
      .send(body);

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza texto plano en GET", async () => {
    const response = await getAttempt()
      .set("Content-Type", "text/plain")
      .send(PRIVATE_MARKER);

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza query adicional", async () => {
    const response = await getAttempt(
      "student",
      `${DETAIL}?userId=${ids.other}`,
    );

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza UUID de intento inválido", async () => {
    const response = await getAttempt(
      "student",
      "/api/v1/assessment-attempts/invalid",
    );

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });
});

// ====================================================
// ERRORES DEL SERVICIO
// ====================================================

describe("D2.5.6.A - Errores públicos", () => {
  it("devuelve 404 uniforme para un intento inaccesible", async () => {
    mocks.detail.mockResolvedValue(null);

    const response = await getAttempt();

    expectFailure(response, 404, "ASSESSMENT_ATTEMPT_NOT_FOUND");

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);
  });

  it("devuelve 404 para evaluación no disponible", async () => {
    mocks.start.mockResolvedValue({
      kind: "REJECT",
      code: "ASSESSMENT_NOT_FOUND",
    });

    const response = await postAttempt().send({ requestId: ids.request });

    expectFailure(response, 404, "ASSESSMENT_NOT_FOUND");
  });

  it("devuelve exclusivamente attemptId en el conflicto propio", async () => {
    mocks.start.mockResolvedValue({
      kind: "REJECT",
      code: "ATTEMPT_ALREADY_OPEN",
      attemptId: ids.attempt,
      privateField: PRIVATE_MARKER,
    });

    const response = await postAttempt().send({ requestId: ids.request });

    expectFailure(response, 409, "ATTEMPT_ALREADY_OPEN");

    expect(response.body.error.details).toStrictEqual({
      attemptId: ids.attempt,
    });
  });

  it("devuelve 503 sin detalles de infraestructura", async () => {
    mocks.start.mockRejectedValue({
      code: "P2034",
      message: PRIVATE_MARKER,
    });

    const response = await postAttempt().send({ requestId: ids.request });

    expectFailure(response, 503, "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE");

    expect(response.body.error.details).toBeUndefined();

    expect(response.body.error.message).toContain("misma clave de inicio");

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("sanitiza un error inesperado de lectura", async () => {
    mocks.detail.mockRejectedValue(new Error(PRIVATE_MARKER));

    const response = await getAttempt();

    expectFailure(response, 500, "ASSESSMENT_ATTEMPT_READ_FAILED");

    expect(response.body.error.details).toBeUndefined();

    expect(mocks.detail).toHaveBeenCalledTimes(1);
  });
});

// ====================================================
// FEATURE FLAG
// ====================================================

describe("D2.5.6.A - Feature flag", () => {
  const disabledCases = [
    {
      name: "configuración ausente",
      configuration: {},
    },
    {
      name: "flag deshabilitado",
      configuration: {
        ...config,
        OFFICIAL_ASSESSMENTS_ENABLED: "false",
      },
    },
    {
      name: "entorno no permitido",
      configuration: {
        ...config,
        NODE_ENV: "production",
      },
    },
    {
      name: "URL de base de datos incompatible",
      configuration: {
        ...config,
        DATABASE_URL: "postgresql://invalid",
      },
    },
  ];

  it.each(disabledCases)(
    "POST permanece cerrado: $name",
    async ({ configuration }) => {
      const response = await request(createApp(configuration))
        .post(START)
        .set("Content-Type", "application/json")
        .send("{");

      expectFailure(response, 404, "ROUTE_NOT_FOUND", false);

      expect(response.headers["cache-control"]).toBeUndefined();

      expect(mocks.session).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
    },
  );

  it.each(disabledCases)(
    "GET permanece cerrado: $name",
    async ({ configuration }) => {
      const response = await request(createApp(configuration))
        .get(DETAIL)
        .set("Cookie", "kaqchikel_session=student");

      expectFailure(response, 404, "ROUTE_NOT_FOUND", false);

      expect(mocks.session).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
    },
  );
});

// ====================================================
// AISLAMIENTO DE RUTAS
// ====================================================

describe("D2.5.6.A - Aislamiento de rutas", () => {
  it("HEAD no ejecuta la consulta del intento", async () => {
    const response = await request(createApp())
      .head(DETAIL)
      .set("Cookie", "kaqchikel_session=student");

    expect(response.status).toBe(404);

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoRepositoryCalls();
  });

  it("preserva el parser de una ruta ajena", async () => {
    const response = await request(createApp())
      .post("/api/v1/test-only-echo")
      .send({ text: "Matyöx" });

    expect(response.status).toBe(200);

    expect(response.body).toStrictEqual({
      success: true,
      data: { text: "Matyöx" },
    });

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoRepositoryCalls();
  });
});

// ====================================================
// D2.5.6.B.1 - TRANSPORTE HTTP
// ====================================================

interface RawHttpOptions {
  method: "POST" | "GET";
  path: string;
  headers?: Record<string, string>;
  chunks: readonly (string | Buffer)[];
}

interface RawHttpResponse {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function sendChunkedRequest(
  options: RawHttpOptions,
): Promise<RawHttpResponse> {
  const server = createApp().listen(0, "127.0.0.1");

  try {
    await once(server, "listening");

    const address = server.address();

    if (!address || typeof address === "string") {
      throw new Error("No fue posible obtener el puerto de prueba.");
    }

    return await new Promise<RawHttpResponse>((resolve, reject) => {
      const call = httpRequest(
        {
          hostname: "127.0.0.1",
          port: address.port,
          method: options.method,
          path: options.path,
          agent: false,

          headers: {
            Connection: "close",
            "Transfer-Encoding": "chunked",
            Cookie: "kaqchikel_session=student",
            Origin: origin,
            ...options.headers,
          },
        },

        (response) => {
          const received: Buffer[] = [];

          response.on("data", (chunk: Buffer) => {
            received.push(chunk);
          });

          response.on("error", reject);

          response.on("end", () => {
            try {
              const body: unknown = JSON.parse(
                Buffer.concat(received).toString("utf8"),
              );

              resolve({
                status: response.statusCode ?? 0,
                headers: response.headers,
                body,
              });
            } catch (error) {
              reject(error);
            }
          });
        },
      );

      call.on("error", reject);

      call.setTimeout(3000, () => {
        call.destroy(new Error("Tiempo de espera HTTP de prueba agotado."));
      });

      for (const chunk of options.chunks) {
        call.write(chunk);
      }

      call.end();
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }
}

describe("D2.5.6.B.1 - Transporte fragmentado", () => {
  it("acepta POST JSON válido mediante chunked", async () => {
    const response = await sendChunkedRequest({
      method: "POST",
      path: START,

      headers: {
        "Content-Type": "application/json",
      },

      chunks: ['{"requestId":"', ids.request, '"}'],
    });

    expect(response.status).toBe(201);

    expect(response.headers["cache-control"]).toBe("private, no-store");

    expect(response.body).toStrictEqual({
      success: true,
      data: created,
    });

    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      ids.assessment,
      ids.user,
      ids.request,
    );

    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("acepta GET con objeto vacío fragmentado", async () => {
    const response = await sendChunkedRequest({
      method: "GET",
      path: DETAIL,

      headers: {
        "Content-Type": "application/json",
      },

      chunks: ["{", "}"],
    });

    expect(response.status).toBe(200);

    expect(response.headers["cache-control"]).toBe("private, no-store");

    expect(response.body).toStrictEqual({
      success: true,
      data: resolvable,
    });

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);

    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("rechaza GET chunked con texto plano", async () => {
    const response = await sendChunkedRequest({
      method: "GET",
      path: DETAIL,

      headers: {
        "Content-Type": "text/plain",
      },

      chunks: [PRIVATE_MARKER],
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza POST chunked sin Content-Type", async () => {
    const response = await sendChunkedRequest({
      method: "POST",
      path: START,

      chunks: [
        JSON.stringify({
          requestId: ids.request,
        }),
      ],
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });
});

// ====================================================
// COMPRESIÓN Y LÍMITE
// ====================================================

describe("D2.5.6.B.1 - Compresión y tamaño", () => {
  it("rechaza cuerpos comprimidos mediante gzip", async () => {
    const payload = gzipSync(
      JSON.stringify({
        requestId: ids.request,
      }),
    );

    const response = await sendChunkedRequest({
      method: "POST",
      path: START,

      headers: {
        "Content-Type": "application/json",
        "Content-Encoding": "gzip",
      },

      chunks: [payload],
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("rechaza un cuerpo superior a 1 MiB", async () => {
    const payload = JSON.stringify({
      requestId: ids.request,
      padding: "x".repeat(1024 * 1024),
    });

    const response = await sendChunkedRequest({
      method: "POST",
      path: START,

      headers: {
        "Content-Type": "application/json",
      },

      chunks: [payload.slice(0, 512 * 1024), payload.slice(512 * 1024)],
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });
});

// ====================================================
// CODIFICACIÓN URI Y PRECEDENCIA
// ====================================================

describe("D2.5.6.B.1 - Codificación URI", () => {
  const invalidStart = "/api/v1/assessments/%E0%A4%A/attempts";

  const invalidDetail = "/api/v1/assessment-attempts/%E0%A4%A";

  it("POST con URI inválida devuelve 400 sanitizado", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await postAttempt("student", invalidStart).send({
        requestId: ids.request,
      });

      expectFailure(response, 400, "VALIDATION_ERROR");

      expect(log).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
    } finally {
      log.mockRestore();
    }
  });

  it("GET con URI inválida devuelve 400 sanitizado", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await getAttempt("student", invalidDetail);

      expectFailure(response, 400, "VALIDATION_ERROR");

      expect(log).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
    } finally {
      log.mockRestore();
    }
  });

  it("Origin precede a la decodificación inválida", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(createApp()).post(invalidStart).send({
        requestId: ids.request,
      });

      expectFailure(response, 403, "CSRF_ORIGIN_DENIED");

      expect(mocks.session).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("la autenticación precede a la decodificación inválida", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(createApp()).get(invalidDetail);

      expectFailure(response, 401, "AUTHENTICATION_REQUIRED");

      expect(mocks.session).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("el módulo deshabilitado devuelve 404 aunque la URI sea inválida", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(createApp({})).post(invalidStart);

      expectFailure(response, 404, "ROUTE_NOT_FOUND", false);

      expect(mocks.session).not.toHaveBeenCalled();
      expectNoRepositoryCalls();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe("D2.5.6.B.2.A - Decodificación única", () => {
  it("POST admite un UUID codificado correctamente", async () => {
    const encodedId = "%61" + ids.assessment.slice(1);

    const response = await postAttempt(
      "student",
      `/api/v1/assessments/${encodedId}/attempts`,
    ).send({
      requestId: ids.request,
    });

    expect(response.status).toBe(201);

    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      ids.assessment,
      ids.user,
      ids.request,
    );

    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("GET admite un UUID codificado correctamente", async () => {
    const encodedId = "%62" + ids.attempt.slice(1);

    const response = await getAttempt(
      "student",
      `/api/v1/assessment-attempts/${encodedId}`,
    );

    expect(response.status).toBe(200);

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);

    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("POST rechaza un UUID doblemente codificado", async () => {
    const encodedId = "%2561" + ids.assessment.slice(1);

    const response = await postAttempt(
      "student",
      `/api/v1/assessments/${encodedId}/attempts`,
    ).send({
      requestId: ids.request,
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("GET rechaza un UUID doblemente codificado", async () => {
    const encodedId = "%2562" + ids.attempt.slice(1);

    const response = await getAttempt(
      "student",
      `/api/v1/assessment-attempts/${encodedId}`,
    );

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("POST rechaza una barra diagonal codificada", async () => {
    const response = await postAttempt(
      "student",
      `/api/v1/assessments/${ids.assessment}%2F/attempts`,
    ).send({
      requestId: ids.request,
    });

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });

  it("GET rechaza un carácter NUL codificado", async () => {
    const response = await getAttempt(
      "student",
      `/api/v1/assessment-attempts/${ids.attempt}%00`,
    );

    expectFailure(response, 400, "VALIDATION_ERROR");

    expectNoRepositoryCalls();
  });
});
