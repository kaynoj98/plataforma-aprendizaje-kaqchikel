import {
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createAssessmentVersionSchema } from "../src/modules/assessments/assessment.version-schema.js";
import { clonePublishedVersion } from "../src/modules/assessments/assessment.version-cloner.js";
import {
  validateStoredPublication,
  type PublicationCandidate,
  type PublicationVersion,
} from "../src/modules/assessments/assessment.publish-validation.js";
import { createAssessmentVersion } from "../src/modules/assessments/assessment.version-repository.js";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { AppError } from "../src/errors/app-error.js";
import { createAdminAssessmentRouter } from "../src/modules/assessments/assessment.routes.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const versionMocks = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    assessment: {
      update: vi.fn(),
    },
    assessmentVersion: {
      findFirst: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
    },
    assessmentQuestion: {
      createMany: vi.fn(),
    },
    assessmentOption: {
      createMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: versionMocks.transaction,
  },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: versionMocks.session,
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
    prisma.$transaction !== versionMocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: " + "Prisma no está correctamente simulado.",
    );
  }
});

describe("C4 - assessment version request schema", () => {
  it.each([1, 6, 2147483646])(
    "accepts valid revision %s",
    (expectedRevision) => {
      const result = createAssessmentVersionSchema.safeParse({
        expectedRevision,
      });

      expect(result.success).toBe(true);

      if (result.success) {
        expect(result.data).toEqual({
          expectedRevision,
        });
      }
    },
  );

  it.each([
    0,
    -1,
    1.5,
    2147483647,
    Number.MAX_SAFE_INTEGER,
    NaN,
    Infinity,
    "6",
    null,
    true,
  ])("rejects invalid revision %s", (expectedRevision) => {
    const result = createAssessmentVersionSchema.safeParse({
      expectedRevision,
    });

    expect(result.success).toBe(false);
  });

  it("requires expectedRevision", () => {
    const result = createAssessmentVersionSchema.safeParse({});

    expect(result.success).toBe(false);
  });

  it.each([
    "sourceVersionId",
    "publishedVersionId",
    "number",
    "sealedAt",
    "actorId",
    "questions",
    "status",
  ])("rejects unauthorized field %s", (field) => {
    const result = createAssessmentVersionSchema.safeParse({
      expectedRevision: 6,

      [field]: "unauthorized",
    });

    expect(result.success).toBe(false);
  });

  it.each([null, [], "invalid", 6])(
    "rejects invalid request body %s",
    (body) => {
      const result = createAssessmentVersionSchema.safeParse(body);

      expect(result.success).toBe(false);
    },
  );
});

const candidate: PublicationCandidate = {
  id: "11111111-1111-4111-8111-111111111111",

  courseId: "22222222-2222-4222-8222-222222222222",

  levelId: "33333333-3333-4333-8333-333333333333",

  unitId: "44444444-4444-4444-8444-444444444444",

  scope: "UNIT",

  status: "PUBLISHED",

  retention: "HIGHEST",

  revision: 6,

  drafts: [],
};

const integrity = {
  hierarchyMatches: true,
  publishedVersionMatches: true,
};

function makePublishedVersion(): PublicationVersion {
  return {
    id: "55555555-5555-4555-8555-555555555555",

    title: "Vocabulario Kaqchikel",

    instructions: "Selecciona la respuesta correcta.",

    passMark: "70.00",

    maxAttempts: 2,

    algorithm: "official-v1",

    solutionPolicy: "AFTER_RELEASE",

    opensAt: new Date("2026-11-01T14:00:00Z"),

    closesAt: new Date("2026-12-01T14:00:00Z"),

    releaseAt: new Date("2026-12-02T14:00:00Z"),

    sealedAt: new Date("2026-10-31T14:00:00Z"),

    attemptCount: 15,

    questions: [
      {
        id: "66666666-6666-4666-8666-666666666666",

        type: "MULTIPLE_CHOICE",

        position: 0,

        prompt: "Selecciona la opción indicada: Ya’",

        feedback: "Retroalimentación técnica.",

        weight: "1.2345",

        rubric: {
          correctOptionKey: "77777777-7777-4777-8777-777777777777",
        },

        mediaId: null,

        mediaSnapshot: null,

        pairCount: 0,

        options: [
          {
            id: "77777777-7777-4777-8777-777777777777",

            position: 0,

            label: "Ya’",
          },
          {
            id: "88888888-8888-4888-8888-888888888888",

            position: 1,

            label: "Q’ij",
          },
        ],
      },
    ],
  };
}

describe("C4 - published version cloning", () => {
  it("creates an independent editable version", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    expect(cloned.id).not.toBe(source.id);

    expect(cloned.sealedAt).toBeNull();

    expect(cloned.attemptCount).toBe(0);

    expect(source.sealedAt).not.toBeNull();

    expect(source.attemptCount).toBe(15);
  });

  it("preserves academic configuration", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    expect(cloned).toMatchObject({
      title: source.title,

      instructions: source.instructions,

      passMark: source.passMark,

      maxAttempts: source.maxAttempts,

      algorithm: source.algorithm,

      solutionPolicy: source.solutionPolicy,

      opensAt: source.opensAt,

      closesAt: source.closesAt,

      releaseAt: source.releaseAt,
    });
  });

  it("copies dates without sharing references", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    expect(cloned.opensAt).toEqual(source.opensAt);

    expect(cloned.opensAt).not.toBe(source.opensAt);

    expect(cloned.closesAt).not.toBe(source.closesAt);

    expect(cloned.releaseAt).not.toBe(source.releaseAt);
  });

  it("generates new unique question and option identifiers", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    const originalIds = [
      source.id,

      ...source.questions.flatMap((question) => [
        question.id,

        ...question.options.map((option) => option.id),
      ]),
    ];

    const clonedIds = [
      cloned.id,

      ...cloned.questions.flatMap((question) => [
        question.id,

        ...question.options.map((option) => option.id),
      ]),
    ];

    expect(new Set(clonedIds).size).toBe(clonedIds.length);

    for (const id of clonedIds) {
      expect(originalIds).not.toContain(id);
    }
  });

  it("remaps the correct option to its new identifier", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    const question = cloned.questions[0]!;

    expect(question.rubric.correctOptionKey).toBe(question.options[0]!.id);

    expect(question.rubric.correctOptionKey).not.toBe(
      source.questions[0]!.options[0]!.id,
    );
  });

  it("preserves Unicode content and decimal weights", () => {
    const source = makePublishedVersion();

    const cloned = clonePublishedVersion(candidate, source, integrity);

    const question = cloned.questions[0]!;

    expect(question.prompt).toBe(source.questions[0]!.prompt);

    expect(question.feedback).toBe(source.questions[0]!.feedback);

    expect(question.weight).toBe("1.2345");

    expect(question.options.map((option) => option.label)).toEqual([
      "Ya’",
      "Q’ij",
    ]);
  });

  it("does not mutate the source definition", () => {
    const source = makePublishedVersion();

    const original = structuredClone(source);

    clonePublishedVersion(candidate, source, integrity);

    expect(source).toEqual(original);
  });

  it("produces a draft compatible with C2 validation", () => {
    const cloned = clonePublishedVersion(
      candidate,
      makePublishedVersion(),
      integrity,
    );

    const result = validateStoredPublication(
      {
        ...candidate,
        drafts: [cloned],
      },
      integrity,
    );

    expect(result.valid).toBe(true);

    expect(result.issues).toEqual([]);
  });

  it("rejects an unsealed source version", () => {
    const source = makePublishedVersion();

    source.sealedAt = null;

    expect(() => clonePublishedVersion(candidate, source, integrity)).toThrow();
  });

  it.each(["DRAFT", "ARCHIVED"])("rejects assessment status %s", (status) => {
    expect(() =>
      clonePublishedVersion(
        {
          ...candidate,
          status,
        },
        makePublishedVersion(),
        integrity,
      ),
    ).toThrow();
  });

  it("rejects an assessment with an existing draft", () => {
    const source = makePublishedVersion();

    expect(() =>
      clonePublishedVersion(
        {
          ...candidate,

          drafts: [
            {
              ...source,
              sealedAt: null,
              attemptCount: 0,
            },
          ],
        },
        source,
        integrity,
      ),
    ).toThrow();
  });

  it("rejects a mismatched publication pointer", () => {
    expect(() =>
      clonePublishedVersion(
        candidate,

        makePublishedVersion(),

        {
          ...integrity,
          publishedVersionMatches: false,
        },
      ),
    ).toThrow();
  });

  it("rejects an invalid correction rubric", () => {
    const source = makePublishedVersion();

    source.questions[0]!.rubric = {
      correctOptionKey: "99999999-9999-4999-8999-999999999999",
    };

    expect(() => clonePublishedVersion(candidate, source, integrity)).toThrow();
  });

  it("rejects unsupported question types", () => {
    const source = makePublishedVersion();

    source.questions[0]!.type = "MATCHING";

    expect(() => clonePublishedVersion(candidate, source, integrity)).toThrow();
  });

  it("rejects unsupported multimedia", () => {
    const source = makePublishedVersion();

    source.questions[0]!.mediaId = "99999999-9999-4999-8999-999999999999";

    expect(() => clonePublishedVersion(candidate, source, integrity)).toThrow();
  });
});

const versionActorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const lockedAssessment = {
  ...candidate,

  publishedVersionId: "55555555-5555-4555-8555-555555555555",
};

function makeStoredSource() {
  const source = makePublishedVersion();

  return {
    ...source,

    number: 1,

    passMark: {
      toFixed: () => source.passMark,
    },

    _count: {
      attempts: source.attemptCount,
    },

    questions: source.questions.map((q) => ({
      ...q,

      weight: {
        toFixed: () => q.weight,
      },

      _count: {
        pairs: q.pairCount,
      },
    })),
  };
}

function setLocks(
  assessment: object | null = lockedAssessment,
  actorAllowed = true,
  hierarchyValid = true,
) {
  versionMocks.tx.$queryRaw
    .mockReset()
    .mockResolvedValueOnce(actorAllowed ? [{ id: versionActorId }] : [])
    .mockResolvedValueOnce(assessment ? [assessment] : [])
    .mockResolvedValueOnce(hierarchyValid ? [{ id: candidate.courseId }] : []);
}

function executeVersionCreation() {
  return createAssessmentVersion(candidate.id, versionActorId, {
    expectedRevision: 6,
  });
}

function expectNoVersionWrites() {
  expect(versionMocks.tx.assessmentVersion.create).not.toHaveBeenCalled();
  expect(versionMocks.tx.assessmentQuestion.createMany).not.toHaveBeenCalled();
  expect(versionMocks.tx.assessmentOption.createMany).not.toHaveBeenCalled();
  expect(versionMocks.tx.assessment.update).not.toHaveBeenCalled();
  expect(versionMocks.tx.auditLog.create).not.toHaveBeenCalled();
}

const versionTrialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const versionHttpConfig = {
  NODE_ENV: "test",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: versionTrialUrl,
  DATABASE_URL: versionTrialUrl,
};

const versionEndpoint = `/api/v1/admin/assessments/${candidate.id}/versions`;

function versionApp(config: NodeJS.ProcessEnv = versionHttpConfig) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/v1/admin", createAdminAssessmentRouter(config));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

function adminVersionPost(path = versionEndpoint) {
  return request(versionApp())
    .post(path)

    .set("Cookie", "kaqchikel_session=synthetic")

    .set("Origin", "http://localhost:3000");
}

describe("C4 - transactional version repository", () => {
  const tx = versionMocks.tx;

  beforeEach(() => {
    vi.resetAllMocks();

    versionMocks.transaction.mockImplementation(
      async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx),
    );

    setLocks();

    tx.assessmentVersion.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeStoredSource());

    tx.assessmentVersion.aggregate.mockResolvedValue({
      _max: {
        number: 1,
      },
    });

    tx.assessmentVersion.create.mockImplementation(async ({ data }) => ({
      id: data.id,
      number: data.number,
      sealedAt: data.sealedAt,
    }));

    tx.assessmentQuestion.createMany.mockResolvedValue({
      count: 1,
    });

    tx.assessmentOption.createMany.mockResolvedValue({
      count: 2,
    });

    tx.assessment.update.mockResolvedValue({
      id: candidate.id,
      status: "PUBLISHED",
      revision: 7,

      publishedVersionId: lockedAssessment.publishedVersionId,
    });

    tx.auditLog.create.mockResolvedValue({
      id: "synthetic-audit",
    });
  });

  // Added the repository tests here.
  it("creates a new draft in one transaction", async () => {
    const result = await executeVersionCreation();

    expect(versionMocks.transaction).toHaveBeenCalledTimes(1);

    expect(versionMocks.transaction).toHaveBeenCalledWith(
      expect.any(Function),
      {
        isolationLevel: "ReadCommitted",
      },
    );

    expect(result).toMatchObject({
      id: candidate.id,
      status: "PUBLISHED",
      revision: 7,

      publishedVersionId: lockedAssessment.publishedVersionId,

      draftVersion: {
        number: 2,
        sealedAt: null,
      },
    });

    expect(result.draftVersionId).toBe(result.draftVersion.id);

    expect(result.draftVersionId).not.toBe(lockedAssessment.publishedVersionId);
  });

  it("persists independent questions and remapped rubrics", async () => {
    const result = await executeVersionCreation();

    const questions = tx.assessmentQuestion.createMany.mock.calls[0]![0].data;

    const options = tx.assessmentOption.createMany.mock.calls[0]![0].data;

    expect(questions).toHaveLength(1);

    expect(options).toHaveLength(2);

    const question = questions[0];

    expect(question.versionId).toBe(result.draftVersionId);

    expect(question.id).not.toBe(makePublishedVersion().questions[0]!.id);

    expect(question.weight).toBe("1.2345");

    expect(options[0].questionId).toBe(question.id);

    expect(options[1].questionId).toBe(question.id);

    expect(question.rubric.correctOptionKey).toBe(options[0].id);

    expect(options.map((o: { label: string }) => o.label)).toEqual([
      "Ya’",
      "Q’ij",
    ]);
  });

  it("updates only the assessment revision", async () => {
    await executeVersionCreation();

    expect(tx.assessment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: candidate.id,

          revision: 6,

          status: "PUBLISHED",

          publishedVersionId: lockedAssessment.publishedVersionId,
        },

        data: {
          revision: {
            increment: 1,
          },
        },
      }),
    );
  });

  it("records the version creation audit", async () => {
    const result = await executeVersionCreation();

    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorUserId: versionActorId,

          action: "ASSESSMENT_VERSION_CREATED",

          entityType: "Assessment",

          entityId: candidate.id,

          newValues: expect.objectContaining({
            revision: 7,

            sourceVersionId: lockedAssessment.publishedVersionId,

            draftVersionId: result.draftVersionId,

            draftVersionNumber: 2,

            questionCount: 1,

            optionCount: 2,
          }),
        }),
      }),
    );
  });

  it("uses the maximum existing version number", async () => {
    tx.assessmentVersion.aggregate.mockResolvedValue({
      _max: {
        number: 4,
      },
    });

    const result = await executeVersionCreation();

    expect(result.draftVersion.number).toBe(5);
  });

  it("rejects an unauthorized administrator", async () => {
    setLocks(lockedAssessment, false);

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "INSUFFICIENT_PERMISSIONS",
    });

    expectNoVersionWrites();
  });

  it("rejects an unknown assessment", async () => {
    setLocks(null);

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_NOT_FOUND",
    });

    expectNoVersionWrites();
  });

  it("rejects a stale revision", async () => {
    setLocks({
      ...lockedAssessment,
      revision: 7,
    });

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_REVISION_CONFLICT",
    });

    expectNoVersionWrites();
  });

  it.each(["DRAFT", "ARCHIVED"])(
    "rejects assessment status %s",
    async (status) => {
      setLocks({
        ...lockedAssessment,
        status,
      });

      await expect(executeVersionCreation()).rejects.toMatchObject({
        code: "ASSESSMENT_VERSION_NOT_ALLOWED",
      });

      expectNoVersionWrites();
    },
  );

  it("rejects an existing editable draft", async () => {
    tx.assessmentVersion.findFirst.mockReset().mockResolvedValueOnce({
      id: "existing-draft",
    });

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_DRAFT_ALREADY_EXISTS",
    });

    expectNoVersionWrites();
  });

  it("rejects an invalid academic hierarchy", async () => {
    setLocks(lockedAssessment, true, false);

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_VERSION_SOURCE_INVALID",
    });

    expectNoVersionWrites();
  });

  it("rejects a missing publication pointer", async () => {
    setLocks({
      ...lockedAssessment,
      publishedVersionId: null,
    });

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_VERSION_SOURCE_INVALID",
    });

    expectNoVersionWrites();
  });

  it("rejects a missing sealed source", async () => {
    tx.assessmentVersion.findFirst
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_VERSION_SOURCE_INVALID",
    });

    expectNoVersionWrites();
  });

  it("rejects version number overflow", async () => {
    tx.assessmentVersion.aggregate.mockResolvedValue({
      _max: {
        number: 2147483647,
      },
    });

    await expect(executeVersionCreation()).rejects.toMatchObject({
      code: "ASSESSMENT_VERSION_NUMBER_INVALID",
    });

    expectNoVersionWrites();
  });

  it("rejects an incomplete question insertion", async () => {
    tx.assessmentQuestion.createMany.mockResolvedValue({
      count: 0,
    });

    await expect(executeVersionCreation()).rejects.toThrow(
      "ASSESSMENT_VERSION_QUESTION_COUNT_MISMATCH",
    );

    expect(tx.assessmentOption.createMany).not.toHaveBeenCalled();

    expect(tx.assessment.update).not.toHaveBeenCalled();

    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("rejects an incomplete option insertion", async () => {
    tx.assessmentOption.createMany.mockResolvedValue({
      count: 1,
    });

    await expect(executeVersionCreation()).rejects.toThrow(
      "ASSESSMENT_VERSION_OPTION_COUNT_MISMATCH",
    );

    expect(tx.assessment.update).not.toHaveBeenCalled();

    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("propagates audit failures from the transaction", async () => {
    const failure = new Error("Synthetic audit failure");

    tx.auditLog.create.mockRejectedValue(failure);

    await expect(executeVersionCreation()).rejects.toBe(failure);

    expect(tx.assessmentVersion.create).toHaveBeenCalledTimes(1);

    expect(tx.assessment.update).toHaveBeenCalledTimes(1);

    expect(versionMocks.transaction).toHaveBeenCalledTimes(1);
  });

  describe("C4 - administrative version HTTP endpoint", () => {
    beforeEach(() => {
      versionMocks.session.mockResolvedValue({
        sessionId: "synthetic-session",

        expiresAt: new Date("2099-01-01T00:00:00Z"),

        user: {
          id: versionActorId,
          role: "ADMIN",
          profileType: "OTHER",
          status: "ACTIVE",
        },
      });
    });

    // 1. Successful creation.

    it("creates a version and returns HTTP 201", async () => {
      const response = await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(201);

      expect(response.body).toMatchObject({
        success: true,

        data: {
          id: candidate.id,

          status: "PUBLISHED",

          revision: 7,

          publishedVersionId: lockedAssessment.publishedVersionId,

          draftVersion: {
            number: 2,
            sealedAt: null,
          },
        },
      });

      expect(response.body.data.draftVersionId).toBe(
        response.body.data.draftVersion.id,
      );

      expect(response.headers["cache-control"]).toBe("private, no-store");

      expect(versionMocks.transaction).toHaveBeenCalledTimes(1);

      expect(tx.$queryRaw.mock.calls[0]![1]).toBe(versionActorId);

      expect(tx.$queryRaw.mock.calls[1]![1]).toBe(candidate.id);

      const body = JSON.stringify(response.body);

      expect(body).not.toContain('"rubric"');

      expect(body).not.toContain('"correctOptionKey"');

      expect(body).not.toContain('"questions"');

      expect(body).not.toContain('"passwordHash"');
    });

    // 2. Authentication.

    it("requires an authenticated session", async () => {
      await request(versionApp())
        .post(versionEndpoint)

        .set("Origin", "http://localhost:3000")

        .send({
          expectedRevision: 6,
        })

        .expect(401);

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects an invalid session", async () => {
      versionMocks.session.mockRejectedValue(
        new AppError(401, "INVALID_SESSION", "Sesión inválida."),
      );

      await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(401);

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    // 3. Authorization.

    it.each(["STUDENT", "TEACHER"])(
      "denies USER with profile %s",
      async (profileType) => {
        versionMocks.session.mockResolvedValue({
          user: {
            id: versionActorId,
            role: "USER",
            profileType,
            status: "ACTIVE",
          },
        });

        await adminVersionPost()
          .send({
            expectedRevision: 6,
          })

          .expect(403);

        expect(versionMocks.transaction).not.toHaveBeenCalled();
      },
    );

    // 4. Origin protection.

    it("rejects a missing Origin", async () => {
      await request(versionApp())
        .post(versionEndpoint)

        .set("Cookie", "kaqchikel_session=synthetic")

        .send({
          expectedRevision: 6,
        })

        .expect(403);

      expect(versionMocks.session).not.toHaveBeenCalled();

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects a foreign Origin", async () => {
      await request(versionApp())
        .post(versionEndpoint)

        .set("Cookie", "kaqchikel_session=synthetic")

        .set("Origin", "https://unauthorized.example.invalid")

        .send({
          expectedRevision: 6,
        })

        .expect(403);

      expect(versionMocks.session).not.toHaveBeenCalled();

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    // 5. Request validation.

    it("rejects an invalid assessment UUID", async () => {
      await adminVersionPost("/api/v1/admin/assessments/invalid/versions")
        .send({
          expectedRevision: 6,
        })

        .expect(400);

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects unexpected query parameters", async () => {
      await adminVersionPost(`${versionEndpoint}?force=true`)
        .send({
          expectedRevision: 6,
        })

        .expect(400);

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    it.each([
      {},

      {
        expectedRevision: "6",
      },

      {
        expectedRevision: 6,
        actorId: versionActorId,
      },
    ])("rejects invalid request body %j", async (body) => {
      await adminVersionPost()
        .send(body)

        .expect(400);

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    // 6. Feature flag.

    it("does not expose the disabled endpoint", async () => {
      const disabledApp = versionApp({
        ...versionHttpConfig,

        OFFICIAL_ASSESSMENTS_ENABLED: "false",
      });

      await request(disabledApp)
        .post(versionEndpoint)

        .set("Origin", "http://localhost:3000")

        .set("Cookie", "kaqchikel_session=synthetic")

        .send({
          expectedRevision: 6,
        })

        .expect(404);

      expect(versionMocks.session).not.toHaveBeenCalled();

      expect(versionMocks.transaction).not.toHaveBeenCalled();
    });

    // 7. Domain conflicts.

    it("returns 409 for a stale revision", async () => {
      setLocks({
        ...lockedAssessment,
        revision: 7,
      });

      const response = await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(409);

      expect(response.body.error.code).toBe("ASSESSMENT_REVISION_CONFLICT");

      expectNoVersionWrites();
    });

    it("returns 409 when a draft already exists", async () => {
      tx.assessmentVersion.findFirst

        .mockReset()

        .mockResolvedValueOnce({
          id: "existing-draft",
        });

      const response = await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(409);

      expect(response.body.error.code).toBe("ASSESSMENT_DRAFT_ALREADY_EXISTS");

      expectNoVersionWrites();
    });

    it("returns 404 for an unknown assessment", async () => {
      setLocks(null);

      const response = await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(404);

      expect(response.body.error.code).toBe("ASSESSMENT_NOT_FOUND");

      expectNoVersionWrites();
    });

    // 8. Prisma conflict handling.

    it.each(["P2002", "P2034", "P2025"])(
      "maps Prisma error %s to HTTP 409",
      async (code) => {
        versionMocks.transaction.mockRejectedValue({
          code,

          message: "Synthetic internal database detail",
        });

        const response = await adminVersionPost()
          .send({
            expectedRevision: 6,
          })

          .expect(409);

        expect(response.body.error.code).toBe("ASSESSMENT_VERSION_CONFLICT");

        expect(JSON.stringify(response.body)).not.toContain(
          "Synthetic internal database detail",
        );
      },
    );

    // 9. Internal error sanitization.

    it("sanitizes unexpected database failures", async () => {
      versionMocks.transaction.mockRejectedValue(
        new Error("Synthetic private database information"),
      );

      const response = await adminVersionPost()
        .send({
          expectedRevision: 6,
        })

        .expect(500);

      expect(response.body.error.code).toBe("ASSESSMENT_VERSION_CREATE_FAILED");

      expect(JSON.stringify(response.body)).not.toContain(
        "Synthetic private database information",
      );
    });
  });
});
