import {
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { publishAssessmentSchema } from "../src/modules/assessments/assessment.publish-schema.js";
import { AppError } from "../src/errors/app-error.js";
import type { PublicationCandidate } from "../src/modules/assessments/assessment.publish-validation.js";
import { publishAssessment } from "../src/modules/assessments/assessment.publish-repository.js";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { createAdminAssessmentRouter } from "../src/modules/assessments/assessment.routes.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  lock: vi.fn(),
  readCandidate: vi.fn(),
  updateVersion: vi.fn(),
  updateAssessment: vi.fn(),
  createAudit: vi.fn(),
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

vi.mock("../src/modules/assessments/assessment.repository.js", () => ({
  assessmentRepository: {},
  readPublicationCandidate: mocks.readCandidate,
}));

// D2.6: protección de las pruebas históricas simuladas.

const connectionGuard = vi.hoisted(() => ({
  attempts: 0,
}));

vi.mock("@prisma/adapter-pg", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " + "El adaptador PostgreSQL no está permitido.",
  );
});

vi.mock("pg", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " +
      "El acceso directo a PostgreSQL no está permitido.",
  );
});

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: " + "Prisma no está correctamente simulado.",
    );
  }
});

describe("official assessment publication schema", () => {
  it.each([1, 5, 2147483646])("accepts revision %s", (expectedRevision) => {
    const result = publishAssessmentSchema.parse({
      expectedRevision,
    });

    expect(result).toEqual({
      expectedRevision,
    });
  });

  it.each([0, -1, 1.5, 2147483647, "5", null, true])(
    "rejects invalid revision %s",
    (expectedRevision) => {
      const result = publishAssessmentSchema.safeParse({
        expectedRevision,
      });

      expect(result.success).toBe(false);
    },
  );

  it.each([{ body: {} }, { body: null }, { body: [] }, { body: undefined }])(
    "rejects an invalid request body",
    ({ body }) => {
      const result = publishAssessmentSchema.safeParse(body);

      expect(result.success).toBe(false);
    },
  );

  it.each(["actorId", "assessmentId", "versionId", "sealedAt", "status"])(
    "rejects client-controlled field %s",
    (field) => {
      const result = publishAssessmentSchema.safeParse({
        expectedRevision: 5,
        [field]: "unauthorized",
      });

      expect(result.success).toBe(false);
    },
  );
});

const assessmentId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const draftId = "33333333-3333-4333-8333-333333333333";
const previousVersionId = "44444444-4444-4444-8444-444444444444";
const questionId = "55555555-5555-4555-8555-555555555555";
const correctOptionId = "66666666-6666-4666-8666-666666666666";
const incorrectOptionId = "77777777-7777-4777-8777-777777777777";

const input = {
  expectedRevision: 5,
};

function parent(status = "DRAFT", revision = 5) {
  return {
    id: assessmentId,
    status,
    revision,
    publishedVersionId: status === "PUBLISHED" ? previousVersionId : null,
  };
}

function storedCandidate(status = "DRAFT") {
  const candidate: PublicationCandidate = {
    id: assessmentId,

    courseId: "88888888-8888-4888-8888-888888888888",

    levelId: "99999999-9999-4999-8999-999999999999",

    unitId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",

    scope: "UNIT",
    status,
    retention: "HIGHEST",
    revision: 5,

    drafts: [
      {
        id: draftId,
        sealedAt: null,
        algorithm: "official-v1",

        title: "Evaluación de saludos",
        instructions: "Selecciona una respuesta.",

        passMark: "70.00",
        maxAttempts: 2,

        opensAt: null,
        closesAt: null,
        releaseAt: null,

        solutionPolicy: "NEVER",
        attemptCount: 0,

        questions: [
          {
            id: questionId,
            type: "MULTIPLE_CHOICE",
            position: 0,

            prompt: "Selecciona la opción correcta.",
            feedback: "",
            weight: "1.0000",

            rubric: {
              correctOptionKey: correctOptionId,
            },

            mediaId: null,
            mediaSnapshot: null,
            pairCount: 0,

            options: [
              {
                id: correctOptionId,
                position: 0,
                label: "A",
              },
              {
                id: incorrectOptionId,
                position: 1,
                label: "B",
              },
            ],
          },
        ],
      },
    ],
  };

  return {
    candidate,
    integrity: {
      hierarchyMatches: true,
      publishedVersionMatches: true,
    },
  };
}

function setLocks(
  actors = [{ id: actorId }],
  assessments = [parent()],
  versions = [
    {
      id: draftId,
      sealed_at: null,
    },
  ],
) {
  mocks.lock.mockReset();

  mocks.lock
    .mockResolvedValueOnce(actors)
    .mockResolvedValueOnce(assessments)
    .mockResolvedValueOnce(versions);
}

function expectNoWrites() {
  expect(mocks.updateVersion).not.toHaveBeenCalled();

  expect(mocks.updateAssessment).not.toHaveBeenCalled();

  expect(mocks.createAudit).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();

  setLocks();

  mocks.readCandidate.mockResolvedValue(storedCandidate());

  mocks.updateVersion.mockImplementation(async ({ data }) => ({
    id: draftId,
    number: 1,
    sealedAt: data.sealedAt,
  }));

  mocks.updateAssessment.mockResolvedValue({
    id: assessmentId,
    status: "PUBLISHED",
    revision: 6,
    publishedVersionId: draftId,
  });

  mocks.createAudit.mockResolvedValue({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  });

  mocks.transaction.mockImplementation(async (run) =>
    run({
      $queryRaw: mocks.lock,

      assessmentVersion: {
        update: mocks.updateVersion,
      },

      assessment: {
        update: mocks.updateAssessment,
      },

      auditLog: {
        create: mocks.createAudit,
      },
    }),
  );
});

describe("C3 official publication repository", () => {
  // Successful publication and republication.

  it.each(["DRAFT", "PUBLISHED"])(
    "publishes a valid %s assessment",
    async (status) => {
      setLocks([{ id: actorId }], [parent(status)]);

      mocks.readCandidate.mockResolvedValue(storedCandidate(status));

      const versionNumber = status === "DRAFT" ? 1 : 2;

      mocks.updateVersion.mockImplementation(async ({ data }) => ({
        id: draftId,
        number: versionNumber,
        sealedAt: data.sealedAt,
      }));

      const result = await publishAssessment(assessmentId, actorId, input);

      expect(result).toEqual({
        id: assessmentId,
        status: "PUBLISHED",
        revision: 6,
        publishedVersionId: draftId,

        publishedVersion: {
          id: draftId,
          number: versionNumber,
          sealedAt: expect.any(Date),
        },
      });

      expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "ReadCommitted",
      });

      expect(mocks.lock).toHaveBeenCalledTimes(3);

      expect(mocks.readCandidate).toHaveBeenCalledTimes(1);

      expect(mocks.updateVersion).toHaveBeenCalledTimes(1);

      expect(mocks.updateAssessment).toHaveBeenCalledTimes(1);

      expect(mocks.createAudit).toHaveBeenCalledTimes(1);

      expect(mocks.updateVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: draftId,
            assessmentId,
            sealedAt: null,
          },

          data: {
            sealedAt: expect.any(Date),
          },
        }),
      );

      expect(mocks.updateAssessment).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: assessmentId,
            revision: 5,
          },

          data: {
            status: "PUBLISHED",
            publishedVersionId: draftId,
            revision: {
              increment: 1,
            },
          },
        }),
      );

      expect(mocks.createAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorUserId: actorId,
            action: "ASSESSMENT_PUBLISHED",
            entityType: "Assessment",
            entityId: assessmentId,

            oldValues: expect.objectContaining({
              status,
              revision: 5,

              publishedVersionId:
                status === "PUBLISHED" ? previousVersionId : null,
            }),

            newValues: expect.objectContaining({
              status: "PUBLISHED",
              revision: 6,
              publishedVersionId: draftId,
              versionNumber,
            }),
          }),
        }),
      );

      // Verify operation order.

      const order = [
        ...mocks.lock.mock.invocationCallOrder,
        ...mocks.readCandidate.mock.invocationCallOrder,
        ...mocks.updateVersion.mock.invocationCallOrder,
        ...mocks.updateAssessment.mock.invocationCallOrder,
        ...mocks.createAudit.mock.invocationCallOrder,
      ];

      expect(order).toEqual([...order].sort((a, b) => a - b));
    },
  );

  // Unauthorized actor.

  it("rejects an unauthorized administrator", async () => {
    setLocks([]);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "INSUFFICIENT_PERMISSIONS",
    });

    expectNoWrites();
  });

  // Missing assessment.

  it("rejects a missing assessment", async () => {
    setLocks([{ id: actorId }], []);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_NOT_FOUND",
    });

    expectNoWrites();
  });

  // Stale revision.

  it("rejects an outdated revision", async () => {
    setLocks([{ id: actorId }], [parent("DRAFT", 6)]);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_REVISION_CONFLICT",
    });

    expectNoWrites();
  });

  // Archived assessment.

  it("rejects an archived assessment", async () => {
    setLocks([{ id: actorId }], [parent("ARCHIVED")]);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_NOT_EDITABLE",
    });

    expectNoWrites();
  });

  // Missing or duplicate editable drafts.

  it("rejects a missing editable draft", async () => {
    setLocks([{ id: actorId }], [parent()], []);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_NO_EDITABLE_DRAFT",
    });

    expectNoWrites();
  });

  it("rejects multiple editable drafts", async () => {
    setLocks(
      [{ id: actorId }],
      [parent()],
      [
        {
          id: draftId,
          sealed_at: null,
        },
        {
          id: previousVersionId,
          sealed_at: null,
        },
      ],
    );

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_NO_EDITABLE_DRAFT",
    });

    expectNoWrites();
  });

  // Stored candidate consistency.

  it.each(["missing", "revision", "draft"])(
    "rejects an inconsistent candidate: %s",
    async (scenario) => {
      const stored = storedCandidate();

      if (scenario === "missing") {
        mocks.readCandidate.mockResolvedValue(null);
      } else {
        if (scenario === "revision") {
          stored.candidate.revision = 6;
        }

        if (scenario === "draft") {
          stored.candidate.drafts[0]!.id = previousVersionId;
        }

        mocks.readCandidate.mockResolvedValue(stored);
      }

      await expect(
        publishAssessment(assessmentId, actorId, input),
      ).rejects.toMatchObject({
        code: "ASSESSMENT_PUBLICATION_CONFLICT",
      });

      expectNoWrites();
    },
  );

  // Real academic validation.

  it("rejects an empty academic draft", async () => {
    const stored = storedCandidate();

    stored.candidate.drafts[0]!.questions = [];

    mocks.readCandidate.mockResolvedValue(stored);

    const operation = publishAssessment(assessmentId, actorId, input);

    await expect(operation).rejects.toBeInstanceOf(AppError);

    await expect(operation).rejects.toMatchObject({
      code: "ASSESSMENT_PUBLICATION_INVALID",
    });

    expectNoWrites();
  });

  it("rejects invalid academic hierarchy", async () => {
    const stored = storedCandidate();

    stored.integrity.hierarchyMatches = false;

    mocks.readCandidate.mockResolvedValue(stored);

    await expect(
      publishAssessment(assessmentId, actorId, input),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_PUBLICATION_INVALID",
    });

    expectNoWrites();
  });

  // Failure propagation.

  it("stops if sealing fails", async () => {
    const failure = new Error("SYNTHETIC_SEAL_FAILURE");

    mocks.updateVersion.mockRejectedValue(failure);

    await expect(publishAssessment(assessmentId, actorId, input)).rejects.toBe(
      failure,
    );

    expect(mocks.updateAssessment).not.toHaveBeenCalled();

    expect(mocks.createAudit).not.toHaveBeenCalled();
  });

  it("stops if assessment update fails", async () => {
    const failure = new Error("SYNTHETIC_UPDATE_FAILURE");

    mocks.updateAssessment.mockRejectedValue(failure);

    await expect(publishAssessment(assessmentId, actorId, input)).rejects.toBe(
      failure,
    );

    expect(mocks.updateVersion).toHaveBeenCalledTimes(1);

    expect(mocks.createAudit).not.toHaveBeenCalled();
  });

  it("propagates an audit failure", async () => {
    const failure = new Error("SYNTHETIC_AUDIT_FAILURE");

    mocks.createAudit.mockRejectedValue(failure);

    await expect(publishAssessment(assessmentId, actorId, input)).rejects.toBe(
      failure,
    );

    expect(mocks.updateVersion).toHaveBeenCalledTimes(1);

    expect(mocks.updateAssessment).toHaveBeenCalledTimes(1);

    expect(mocks.createAudit).toHaveBeenCalledTimes(1);
  });

  it("does not report success if commit fails", async () => {
    const failure = new Error("SYNTHETIC_COMMIT_FAILURE");

    mocks.transaction.mockImplementationOnce(async (run) => {
      await run({
        $queryRaw: mocks.lock,

        assessmentVersion: {
          update: mocks.updateVersion,
        },

        assessment: {
          update: mocks.updateAssessment,
        },

        auditLog: {
          create: mocks.createAudit,
        },
      });

      throw failure;
    });

    await expect(publishAssessment(assessmentId, actorId, input)).rejects.toBe(
      failure,
    );
  });
});

const trialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const httpConfig: NodeJS.ProcessEnv = {
  NODE_ENV: "test",

  OFFICIAL_ASSESSMENTS_ENABLED: "true",

  OFFICIAL_TEST_ENV: "disposable-development",

  OFFICIAL_TEST_DATABASE_URL: trialUrl,

  DATABASE_URL: trialUrl,
};

const publishPath = `/api/v1/admin/assessments/${assessmentId}/publish`;

function publicationApp(config: NodeJS.ProcessEnv = httpConfig) {
  const app = express();

  app.use(express.json());
  app.use(cookieParser());

  app.use("/api/v1/admin", createAdminAssessmentRouter(config));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function adminPublish(
  path = publishPath,
  config: NodeJS.ProcessEnv = httpConfig,
) {
  return request(publicationApp(config))
    .post(path)
    .set("Origin", "http://localhost:3000")
    .set("Cookie", "kaqchikel_session=synthetic");
}

describe("C3 official ADMIN publication endpoint", () => {
  beforeEach(() => {
    mocks.session.mockResolvedValue({
      user: {
        id: actorId,
        role: "ADMIN",
        profileType: "OTHER",
        status: "ACTIVE",
      },
    });
  });

  // 1. Successful publication and republication.

  it.each(["DRAFT", "PUBLISHED"])(
    "publishes a valid %s assessment through HTTP",
    async (status) => {
      setLocks([{ id: actorId }], [parent(status)]);

      mocks.readCandidate.mockResolvedValue(storedCandidate(status));

      const versionNumber = status === "DRAFT" ? 1 : 2;

      mocks.updateVersion.mockImplementation(async ({ data }) => ({
        id: draftId,
        number: versionNumber,
        sealedAt: data.sealedAt,
      }));

      const response = await adminPublish().send(input).expect(200);

      expect(response.headers["cache-control"]).toBe("private, no-store");

      expect(response.body).toEqual({
        success: true,

        data: {
          id: assessmentId,
          status: "PUBLISHED",
          revision: 6,
          publishedVersionId: draftId,

          publishedVersion: {
            id: draftId,
            number: versionNumber,
            sealedAt: expect.any(String),
          },
        },
      });

      expect(
        Number.isFinite(
          Date.parse(response.body.data.publishedVersion.sealedAt),
        ),
      ).toBe(true);

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expect(mocks.lock.mock.calls[0]?.[1]).toBe(actorId);

      expect(mocks.createAudit).toHaveBeenCalledTimes(1);
    },
  );

  // 2. Authentication.

  it("requires an authenticated session", async () => {
    await request(publicationApp())
      .post(publishPath)
      .set("Origin", "http://localhost:3000")
      .send(input)
      .expect(401);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid session", async () => {
    mocks.session.mockRejectedValue(
      new AppError(401, "AUTHENTICATION_REQUIRED", "Sesión inválida."),
    );

    await adminPublish().send(input).expect(401);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  // 3. Role authorization.

  it.each(["STUDENT", "TEACHER"])(
    "rejects USER with profile %s",
    async (profileType) => {
      mocks.session.mockResolvedValue({
        user: {
          id: actorId,
          role: "USER",
          profileType,
          status: "ACTIVE",
        },
      });

      await adminPublish().send(input).expect(403);

      expect(mocks.transaction).not.toHaveBeenCalled();

      expectNoWrites();
    },
  );

  // 4. CSRF protection.

  it("rejects an untrusted Origin", async () => {
    await request(publicationApp())
      .post(publishPath)
      .set("Origin", "https://untrusted.invalid")
      .set("Cookie", "kaqchikel_session=synthetic")
      .send(input)
      .expect(403);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a missing Origin", async () => {
    await request(publicationApp())
      .post(publishPath)
      .set("Cookie", "kaqchikel_session=synthetic")
      .send(input)
      .expect(403);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  // 5. HTTP validation.

  it("rejects an invalid assessment UUID", async () => {
    await adminPublish("/api/v1/admin/assessments/invalid/publish")
      .send(input)
      .expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected query parameters", async () => {
    await adminPublish(`${publishPath}?force=true`).send(input).expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { expectedRevision: 0 },
    { expectedRevision: "5" },
    { expectedRevision: 5, status: "PUBLISHED" },
  ])("rejects an invalid publication body: %j", async (body) => {
    await adminPublish().send(body).expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();

    expectNoWrites();
  });

  // 6. Feature flag and environment isolation.

  it.each([
    {
      OFFICIAL_ASSESSMENTS_ENABLED: "false",
    },
    {
      NODE_ENV: "production",
    },
  ])("does not expose publication with configuration %j", async (overrides) => {
    await adminPublish(publishPath, {
      ...httpConfig,
      ...overrides,
    })
      .send(input)
      .expect(404);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  // 7. Domain errors.

  it.each([
    {
      status: 403,
      code: "INSUFFICIENT_PERMISSIONS",
      prepare: () => setLocks([]),
    },
    {
      status: 404,
      code: "ASSESSMENT_NOT_FOUND",
      prepare: () => setLocks([{ id: actorId }], []),
    },
    {
      status: 409,
      code: "ASSESSMENT_REVISION_CONFLICT",
      prepare: () => setLocks([{ id: actorId }], [parent("DRAFT", 6)]),
    },
    {
      status: 409,
      code: "ASSESSMENT_NOT_EDITABLE",
      prepare: () => setLocks([{ id: actorId }], [parent("ARCHIVED")]),
    },
    {
      status: 409,
      code: "ASSESSMENT_NO_EDITABLE_DRAFT",
      prepare: () => setLocks([{ id: actorId }], [parent()], []),
    },
    {
      status: 400,
      code: "ASSESSMENT_PUBLICATION_INVALID",
      prepare: () => {
        const stored = storedCandidate();

        stored.candidate.drafts[0]!.questions = [];

        mocks.readCandidate.mockResolvedValue(stored);
      },
    },
  ])("returns $status for $code", async ({ status, code, prepare }) => {
    prepare();

    const response = await adminPublish().send(input).expect(status);

    expect(response.body.success).toBe(false);

    expect(response.body.error.code).toBe(code);

    expect(response.headers["cache-control"]).toBe("private, no-store");

    expectNoWrites();
  });

  // 8. Prisma conflict translation.

  it.each(["P2002", "P2034", "P2025"])(
    "translates Prisma conflict %s",
    async (code) => {
      mocks.transaction.mockRejectedValueOnce({
        code,
        message: "SYNTHETIC_PRIVATE_DATABASE_DETAIL",
      });

      const response = await adminPublish().send(input).expect(409);

      expect(response.body.error.code).toBe("ASSESSMENT_PUBLICATION_CONFLICT");

      expect(JSON.stringify(response.body)).not.toContain(
        "SYNTHETIC_PRIVATE_DATABASE_DETAIL",
      );

      expect(mocks.transaction).toHaveBeenCalledTimes(1);
    },
  );

  // 9. Unexpected storage failure.

  it("sanitizes an unexpected audit failure", async () => {
    mocks.createAudit.mockRejectedValue(
      new Error("SYNTHETIC_PRIVATE_DATABASE_DETAIL"),
    );

    const response = await adminPublish().send(input).expect(500);

    expect(response.body.success).toBe(false);

    expect(response.body.error.code).toBe("ASSESSMENT_PUBLICATION_FAILED");

    expect(JSON.stringify(response.body)).not.toContain(
      "SYNTHETIC_PRIVATE_DATABASE_DETAIL",
    );

    expect(response.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
});
