import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../src/generated/prisma/client.js";
import { AppError } from "../src/errors/app-error.js";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  execute: vi.fn(),
  query: vi.fn(),
  enrollment: vi.fn(),
  count: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: mocks.session,
  },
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

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no está permitido en las pruebas HTTP simuladas de D1.",
  );
});

vi.mock("pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Acceso directo a PostgreSQL no permitido.",
  );
});

import { createStudentAssessmentRouter } from "../src/modules/assessments/assessment.student-routes.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";
import type { AuthContext } from "../src/modules/auth/auth.types.js";
import type { StudentAssessmentRow } from "../src/modules/assessments/assessment.student-projection.js";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const courseId = "33333333-3333-4333-8333-333333333333";
const enrollmentId = "44444444-4444-4444-8444-444444444444";
const otherEnrollmentId = "55555555-5555-4555-8555-555555555555";
const assessmentId = "66666666-6666-4666-8666-666666666666";
const versionId = "77777777-7777-4777-8777-777777777777";
const attemptId = "88888888-8888-4888-8888-888888888888";
const levelId = "99999999-9999-4999-8999-999999999999";
const unitId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const now = new Date("2026-11-30T19:00:00.000Z");
const before = new Date("2026-11-30T18:00:00.000Z");
const after = new Date("2026-11-30T20:00:00.000Z");

const trialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const config: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: trialUrl,
  DATABASE_URL: trialUrl,
};

const listing = `/api/v1/courses/${courseId}/assessments`;
const detail = `/api/v1/assessments/${assessmentId}`;

function makeAuth(
  id = userId,
  role: "USER" | "ADMIN" = "USER",
  profileType: "STUDENT" | "TEACHER" | "OTHER" = "STUDENT",
): AuthContext {
  return {
    sessionId: "synthetic-session",
    expiresAt: new Date("2099-01-01T00:00:00Z"),

    user: {
      id,
      firstName: "Synthetic",
      lastName: "D1",
      email: "d1@example.invalid",
      role,
      profileType,
      status: "ACTIVE",
      emailVerifiedAt: null,
      lastLoginAt: null,
      createdAt: before,
      updatedAt: before,
    },
  };
}

function makeRow(
  changes: Partial<StudentAssessmentRow> = {},
): StudentAssessmentRow {
  return {
    id: assessmentId,
    courseId,
    levelId,
    unitId,
    scope: "UNIT",
    status: "PUBLISHED",
    retention: "HIGHEST",
    publishedVersionId: versionId,

    publishedVersion: {
      id: versionId,
      assessmentId,
      number: 1,
      title: "Evaluación de Kaqchikel",
      instructions: "Selecciona la respuesta correcta.",
      passMark: new Prisma.Decimal("70.00"),
      maxAttempts: 2,
      opensAt: null,
      closesAt: null,
      solutionPolicy: "NEVER",
      releaseAt: null,
      sealedAt: before,
    },

    attempts: [],
    _count: { attempts: 0 },

    ...changes,
  };
}

function createApp(configuration: NodeJS.ProcessEnv = config) {
  const app = express();

  app.use(express.json());
  app.use(cookieParser());

  app.use("/api/v1", createStudentAssessmentRouter(configuration));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function get(
  path: string,
  token = "student",
  configuration: NodeJS.ProcessEnv = config,
) {
  return request(createApp(configuration))
    .get(path)
    .set("Cookie", `kaqchikel_session=${token}`);
}

function expectPrivateResponse(headers: Record<string, unknown>) {
  expect(headers["cache-control"]).toBe("private, no-store");
}

function expectNoPrivateFields(value: unknown) {
  const serialized = JSON.stringify(value);

  expect(serialized).not.toContain("PRIVATE_");

  for (const key of [
    "rubric",
    "questions",
    "options",
    "correctOptionKey",
    "mediaSnapshot",
    "feedback",
    "responses",
    "submission",
    "requestId",
    "passwordHash",
    "authorId",
    "draftVersion",
    "sealedAt",
    "enrollmentId",
    "userId",
  ]) {
    expect(serialized).not.toContain(`"${key}":`);
  }
}

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: Prisma no está correctamente simulado en las pruebas HTTP D1.",
    );
  }
});

beforeEach(() => {
  vi.resetAllMocks();

  mocks.session.mockImplementation(async (token: string) => {
    switch (token) {
      case "student":
        return makeAuth();

      case "teacher":
        return makeAuth(userId, "USER", "TEACHER");

      case "other":
        return makeAuth(userId, "USER", "OTHER");

      case "admin":
        return makeAuth(userId, "ADMIN");

      case "second-student":
        return makeAuth(otherUserId);

      default:
        throw new AppError(
          401,
          "INVALID_SESSION",
          "Sesión sintética inválida.",
        );
    }
  });

  mocks.execute.mockResolvedValue(0);

  mocks.query.mockResolvedValue([{ now }]);

  mocks.enrollment.mockResolvedValue({
    id: enrollmentId,
    courseId,
  });

  mocks.count.mockResolvedValue(1);
  mocks.findMany.mockResolvedValue([makeRow()]);
  mocks.findFirst.mockResolvedValue(makeRow());

  const makeTransactionClient = () => ({
    $executeRaw: mocks.execute,
    $queryRaw: mocks.query,

    enrollment: {
      findFirst: mocks.enrollment,
    },

    assessment: {
      count: mocks.count,
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
    },
  });

  type MockTransactionClient = ReturnType<typeof makeTransactionClient>;

  mocks.transaction.mockImplementation(
    async (work: (tx: MockTransactionClient) => Promise<unknown>) =>
      work(makeTransactionClient()),
  );
});

describe("D1 - autenticación y autorización HTTP", () => {
  it.each([listing, detail])("requiere sesión: %s", async (path) => {
    const response = await request(createApp()).get(path).expect(401);

    expectPrivateResponse(response.headers);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each(["unknown", "expired", "revoked", "pending", "blocked", "disabled"])(
    "propaga el rechazo de sesión %s",
    async (token) => {
      for (const path of [listing, detail]) {
        const response = await get(path, token).expect(401);

        expectPrivateResponse(response.headers);
      }

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it.each([listing, detail])(
    "rechaza ADMIN en rutas estudiantiles: %s",
    async (path) => {
      const response = await get(path, "admin").expect(403);

      expectPrivateResponse(response.headers);

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it.each(["student", "teacher", "other"])(
    "permite USER inscrito con perfil %s",
    async (token) => {
      for (const path of [listing, detail]) {
        const response = await get(path, token).expect(200);

        expect(response.body.success).toBe(true);

        expectPrivateResponse(response.headers);

        expectNoPrivateFields(response.body);
      }
    },
  );
});

describe("D1 - validación HTTP", () => {
  it.each([
    "/api/v1/courses/invalid/assessments",
    "/api/v1/assessments/invalid",
  ])("rechaza UUID inválido: %s", async (path) => {
    await get(path).expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    "page=0",
    "page=1.5",
    "pageSize=101",
    "page=1&page=2",
    `userId=${otherUserId}`,
    `enrollmentId=${otherEnrollmentId}`,
    "status=DRAFT",
    "includeAnswers=true",
  ])("rechaza query de listado: %s", async (query) => {
    await get(`${listing}?${query}`).expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    `userId=${otherUserId}`,
    `enrollmentId=${otherEnrollmentId}`,
    `versionId=${versionId}`,
    "includeAnswers=true",
  ])("rechaza query de detalle: %s", async (query) => {
    await get(`${detail}?${query}`).expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("D1 - contratos y privacidad HTTP", () => {
  it("devuelve listado paginado", async () => {
    mocks.count.mockResolvedValue(47);

    const response = await get(`${listing}?page=3&pageSize=10`).expect(200);

    expect(response.body).toMatchObject({
      success: true,

      data: {
        assessments: [
          {
            id: assessmentId,
            courseId,
            availability: "AVAILABLE",
            attemptsConsumed: 0,
            remainingAttempts: 2,
            canStart: true,
            canResume: false,
            resumableAttempt: null,
          },
        ],

        pagination: {
          page: 3,
          pageSize: 10,
          totalItems: 47,
          totalPages: 5,
        },

        serverNow: now.toISOString(),
      },
    });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 20,
        take: 10,
      }),
    );

    expectPrivateResponse(response.headers);

    expectNoPrivateFields(response.body);
  });

  it("devuelve detalle sin información privada", async () => {
    const row = makeRow();

    const unsafeVersion = Object.assign(row.publishedVersion!, {
      rubric: "PRIVATE_RUBRIC",
      questions: ["PRIVATE_QUESTION"],
      correctOptionKey: "PRIVATE_CORRECT",
      mediaSnapshot: "PRIVATE_MEDIA",
      feedback: "PRIVATE_FEEDBACK",
    });

    mocks.findFirst.mockResolvedValue(
      Object.assign(
        makeRow({
          publishedVersion: unsafeVersion,
        }),
        {
          authorId: "PRIVATE_AUTHOR",
          draftVersion: "PRIVATE_DRAFT",
        },
      ),
    );

    const response = await get(detail).expect(200);

    expect(response.body).toMatchObject({
      success: true,
      data: {
        assessment: {
          id: assessmentId,
          publishedVersion: {
            id: versionId,
            passMark: "70.00",
          },
        },
        serverNow: now.toISOString(),
      },
    });

    expectPrivateResponse(response.headers);

    expectNoPrivateFields(response.body);
  });

  it.each([listing, detail])(
    "oculta recursos sin inscripción: %s",
    async (path) => {
      mocks.enrollment.mockResolvedValue(null);

      const response = await get(path).expect(404);

      expect(response.body.success).toBe(false);

      expectPrivateResponse(response.headers);

      expect(mocks.findMany).not.toHaveBeenCalled();

      expect(mocks.findFirst).not.toHaveBeenCalled();
    },
  );

  it("oculta evaluaciones no visibles", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await get(detail).expect(404);
  });

  it("devuelve listado vacío para un inscrito", async () => {
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);

    const response = await get(listing).expect(200);

    expect(response.body.data.assessments).toEqual([]);

    expect(response.body.data.pagination).toEqual({
      page: 1,
      pageSize: 20,
      totalItems: 0,
      totalPages: 0,
    });
  });

  it("deriva la inscripción y el intento desde cada sesión", async () => {
    mocks.enrollment.mockImplementation(
      async (args: { where: { userId: string } }) => {
        if (args.where.userId === userId) {
          return {
            id: enrollmentId,
            courseId,
          };
        }

        if (args.where.userId === otherUserId) {
          return {
            id: otherEnrollmentId,
            courseId,
          };
        }

        return null;
      },
    );

    mocks.findFirst.mockImplementation(
      async (args: {
        select: {
          attempts: {
            where: {
              enrollmentId: string;
            };
          };
        };
      }) => {
        const owner = args.select.attempts.where.enrollmentId;

        if (owner === enrollmentId) {
          const row = makeRow();

          return makeRow({
            attempts: [
              {
                id: attemptId,
                number: 1,
                versionId,
                revision: 2,
                startedAt: before,
                expiresAt: after,
                version: row.publishedVersion!,
              },
            ],

            _count: { attempts: 1 },
          });
        }

        if (owner === otherEnrollmentId) {
          return makeRow();
        }

        throw new Error("UNEXPECTED_ENROLLMENT");
      },
    );

    const first = await get(detail, "student").expect(200);

    const second = await get(detail, "second-student").expect(200);

    expect(first.body.data.assessment).toMatchObject({
      availability: "RESUMABLE",
      attemptsConsumed: 1,
      resumableAttempt: {
        id: attemptId,
      },
    });

    expect(second.body.data.assessment).toMatchObject({
      availability: "AVAILABLE",
      attemptsConsumed: 0,
      resumableAttempt: null,
    });

    expect(JSON.stringify(second.body)).not.toContain(attemptId);

    expectNoPrivateFields(first.body);
    expectNoPrivateFields(second.body);
  });
});

describe("D1 - errores y aislamiento del módulo", () => {
  it.each([listing, detail])(
    "sanitiza errores de base de datos: %s",
    async (path) => {
      mocks.transaction.mockRejectedValue(
        new Error("PRIVATE_DATABASE_CONNECTION_ERROR"),
      );

      const response = await get(path).expect(500);

      expect(response.body.success).toBe(false);

      expect(JSON.stringify(response.body)).toContain(
        "STUDENT_ASSESSMENT_READ_FAILED",
      );

      expectNoPrivateFields(response.body);

      expectPrivateResponse(response.headers);
    },
  );

  it.each([
    {
      OFFICIAL_ASSESSMENTS_ENABLED: undefined,
    },
    {
      NODE_ENV: "production",
    },
    {
      OFFICIAL_TEST_ENV: undefined,
    },
    {
      DATABASE_URL: "postgresql://mock:mock@localhost:5433/kaqchikel",
    },
  ])("mantiene el módulo deshabilitado fuera del ensayo", async (changes) => {
    const disabledConfig = {
      ...config,
      ...changes,
    };

    for (const path of [listing, detail]) {
      await get(path, "student", disabledConfig).expect(404);
    }

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([listing, detail])(
    "no registra operaciones de escritura: %s",
    async (path) => {
      const app = createApp();

      await request(app).post(path).expect(404);

      await request(app).put(path).expect(404);

      await request(app).delete(path).expect(404);

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );
});
