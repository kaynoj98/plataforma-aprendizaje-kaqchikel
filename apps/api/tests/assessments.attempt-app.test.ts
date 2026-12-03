import request from "supertest";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthContext } from "../src/modules/auth/auth.types.js";

import type {
  StartAttemptDataDto,
  AttemptDetailDataDto,
} from "../src/modules/assessments/assessment.attempt-dto.js";

// ====================================================
// AISLAMIENTO
// ====================================================

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  start: vi.fn(),
  detail: vi.fn(),
  studentList: vi.fn(),
  studentDetail: vi.fn(),
  classify: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Prisma no está permitido en D2.5.6.B.2.",
  );
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no está permitido.");
});

vi.mock("../src/config/envSchema.js", () => ({
  env: {
    WEB_ORIGIN: "http://localhost:3000",
  },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    NODE_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    SESSION_DURATION_DAYS: 7,
  },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: mocks.session,
  },
}));

// Repositorios D2.

vi.mock("../src/modules/assessments/assessment.attempt-repository.js", () => ({
  assessmentAttemptRepository: {
    start: mocks.start,
  },

  classifyAttemptInfrastructureFailure: mocks.classify,
}));

vi.mock(
  "../src/modules/assessments/assessment.attempt-read-repository.js",
  () => ({
    assessmentAttemptReadRepository: {
      detail: mocks.detail,
    },
  }),
);

// Repositorio D1.
// Se conservan sus rutas, controladores y servicio reales.

vi.mock("../src/modules/assessments/assessment.student-repository.js", () => ({
  studentAssessmentRepository: {
    list: mocks.studentList,
    detail: mocks.studentDetail,
  },
}));

// ====================================================
// ROUTERS AJENOS AL ALCANCE
// ====================================================

vi.mock("../src/modules/assessments/assessment.routes.js", async () => {
  const { Router } = await import("express");

  return {
    createAdminAssessmentRouter: () => Router(),
  };
});

vi.mock("../src/routes/health.routes.js", async () => {
  const { Router } = await import("express");

  return {
    healthRouter: Router(),
  };
});

vi.mock("../src/modules/activities/activity.routes.js", async () => {
  const { Router } = await import("express");

  const router = Router();

  router.post("/test-only-echo", (req, res) => {
    res.status(200).json({
      success: true,
      data: req.body,
    });
  });

  return {
    activityRouter: router,
  };
});

vi.mock("../src/modules/enrollments/enrollment.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminEnrollmentRouter: Router(),
    enrollmentRouter: Router(),
  };
});

vi.mock("../src/modules/auth/auth.routes.js", async () => {
  const { Router } = await import("express");

  return {
    authRouter: Router(),
  };
});

vi.mock("../src/modules/users/user.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminUserRouter: Router(),
    userRouter: Router(),
  };
});

vi.mock("../src/modules/courses/course.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminCourseRouter: Router(),
    courseRouter: Router(),
    publicCourseRouter: Router(),
  };
});

vi.mock(
  "../src/modules/learning-structure/learning-structure.routes.js",
  async () => {
    const { Router } = await import("express");

    return {
      adminLearningRouter: Router(),
      learningRouter: Router(),
      publicLessonRouter: Router(),
    };
  },
);

vi.mock("../src/modules/content-blocks/content-block.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminContentBlockRouter: Router(),
  };
});

vi.mock("../src/modules/media/media.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminMediaRouter: Router(),
    mediaRouter: Router(),
  };
});

vi.mock("../src/modules/vocabulary/vocabulary.routes.js", async () => {
  const { Router } = await import("express");

  return {
    adminVocabularyRouter: Router(),
    publicVocabularyRouter: Router(),
    adminLessonVocabularyRouter: Router(),
    lessonVocabularyRouter: Router(),
  };
});

// ====================================================
// CONFIGURACIÓN Y DATOS SINTÉTICOS
// ====================================================

const origin = "http://localhost:3000";

const trialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const ids = {
  assessment: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  attempt: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  version: "77777777-7777-4777-8777-777777777777",
  request: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  user: "99999999-9999-4999-8999-999999999999",
  course: "55555555-5555-4555-8555-555555555555",
};

const START = `/api/v1/assessments/${ids.assessment}/attempts`;

const DETAIL = `/api/v1/assessment-attempts/${ids.attempt}`;

const D1_DETAIL = `/api/v1/assessments/${ids.assessment}`;

const D1_LIST = `/api/v1/courses/${ids.course}/assessments`;

const cookie = "kaqchikel_session=student";

const now = new Date("2026-11-30T16:00:00.000Z");

const auth: AuthContext = {
  sessionId: "synthetic-session",
  expiresAt: new Date("2099-01-01T00:00:00Z"),

  user: {
    id: ids.user,
    firstName: "Synthetic",
    lastName: "D2",
    email: "d2@example.invalid",
    role: "USER",
    profileType: "STUDENT",
    status: "ACTIVE",
    emailVerifiedAt: null,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  },
};

const created: StartAttemptDataDto = {
  outcome: "CREATED",

  attempt: {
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
    expiresAt: null,
  },

  version: {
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
  },

  serverNow: now.toISOString(),
};

const closed: AttemptDetailDataDto = {
  attempt: {
    ...created.attempt,
    state: "SUBMITTED",
    effectiveState: "SUBMITTED",
    contentStatus: "CLOSED",
    canResume: false,
    revision: 2,
  },

  version: created.version,
  serverNow: created.serverNow,
  questions: null,
  responses: null,
};

// ====================================================
// CARGA CONTROLADA DE LA APP REAL
// ====================================================

async function loadApp(enabled: boolean) {
  vi.resetModules();

  vi.stubEnv("NODE_ENV", "test");

  vi.stubEnv("OFFICIAL_ASSESSMENTS_ENABLED", enabled ? "true" : "false");

  vi.stubEnv("OFFICIAL_TEST_ENV", "disposable-development");

  vi.stubEnv("OFFICIAL_TEST_DATABASE_URL", trialUrl);

  vi.stubEnv("DATABASE_URL", trialUrl);

  try {
    const { app } = await import("../src/app.js");

    return app;
  } finally {
    // Restaurar inmediatamente el entorno.
    vi.unstubAllEnvs();
  }
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.session.mockResolvedValue(auth);

  mocks.start.mockResolvedValue({
    kind: "SUCCESS",
    data: created,
  });

  mocks.detail.mockResolvedValue(closed);

  mocks.studentList.mockResolvedValue(null);
  mocks.studentDetail.mockResolvedValue(null);

  mocks.classify.mockImplementation(() => {
    throw new Error("Clasificación inesperada en pruebas de montaje.");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();

  expect(mocks.classify).not.toHaveBeenCalled();
});

function expectNoAttemptCalls() {
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.detail).not.toHaveBeenCalled();
}

function expectNoStudentCalls() {
  expect(mocks.studentList).not.toHaveBeenCalled();
  expect(mocks.studentDetail).not.toHaveBeenCalled();
}

// ====================================================
// REGISTRO EFECTIVO D2
// ====================================================

describe("D2.5.6.B.2.B - App real", () => {
  it("registra POST D2 antes de los parsers globales", async () => {
    const app = await loadApp(true);

    const response = await request(app)
      .post(START)
      .set("Origin", origin)
      .set("Cookie", cookie)
      .send({
        requestId: ids.request,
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

    expectNoStudentCalls();
  });

  it("registra GET D2 en app.ts", async () => {
    const app = await loadApp(true);

    const response = await request(app).get(DETAIL).set("Cookie", cookie);

    expect(response.status).toBe(200);

    expect(response.body).toStrictEqual({
      success: true,
      data: closed,
    });

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);

    expectNoStudentCalls();
  });

  // ==================================================
  // COEXISTENCIA D1
  // ==================================================

  it("conserva la consulta de evaluaciones D1", async () => {
    const app = await loadApp(true);

    const response = await request(app).get(D1_DETAIL).set("Cookie", cookie);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("ASSESSMENT_NOT_FOUND");

    expect(mocks.studentDetail).toHaveBeenCalledExactlyOnceWith(
      ids.assessment,
      ids.user,
    );

    expectNoAttemptCalls();
  });

  it("conserva el listado de evaluaciones D1", async () => {
    const app = await loadApp(true);

    const response = await request(app).get(D1_LIST).set("Cookie", cookie);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("COURSE_NOT_FOUND");

    expect(mocks.studentList).toHaveBeenCalledTimes(1);

    expectNoAttemptCalls();
  });

  // ==================================================
  // PARSERS GLOBALES
  // ==================================================

  it.each(["json", "form"])("conserva el parser global %s", async (format) => {
    const app = await loadApp(true);

    const response = await request(app)
      .post("/api/v1/test-only-echo")
      .type(format)
      .send({
        text: "Matyöx",
      });

    expect(response.status).toBe(200);

    expect(response.body).toStrictEqual({
      success: true,
      data: {
        text: "Matyöx",
      },
    });

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });

  // ==================================================
  // CORS Y PRECEDENCIA
  // ==================================================

  it("procesa CORS preflight sin ejecutar intentos", async () => {
    const app = await loadApp(true);

    const response = await request(app)
      .options(START)
      .set("Origin", origin)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(response.status).toBe(204);

    expect(response.headers["access-control-allow-origin"]).toBe(origin);

    expect(response.headers["access-control-allow-credentials"]).toBe("true");

    expect(response.headers["access-control-allow-methods"]).toContain("POST");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });

  it("CSRF precede al parser global de JSON", async () => {
    const app = await loadApp(true);

    const response = await request(app)
      .post(START)
      .set("Origin", "https://example.invalid")
      .set("Cookie", cookie)
      .type("json")
      .send("{");

    expect(response.status).toBe(403);

    expect(response.body.error.code).toBe("CSRF_ORIGIN_DENIED");

    expect(response.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });

  // ==================================================
  // FEATURE FLAG DESHABILITADO
  // ==================================================

  it("POST permanece cerrado con flag deshabilitado", async () => {
    const app = await loadApp(false);

    const response = await request(app).post(START).type("json").send("{");

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("ROUTE_NOT_FOUND");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });

  it("GET permanece cerrado con flag deshabilitado", async () => {
    const app = await loadApp(false);

    const response = await request(app).get(DETAIL).set("Cookie", cookie);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("ROUTE_NOT_FOUND");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });

  it("D1 conserva su feature flag deshabilitado", async () => {
    const app = await loadApp(false);

    const response = await request(app).get(D1_DETAIL).set("Cookie", cookie);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("ROUTE_NOT_FOUND");

    expect(mocks.session).not.toHaveBeenCalled();
    expectNoAttemptCalls();
    expectNoStudentCalls();
  });
});
