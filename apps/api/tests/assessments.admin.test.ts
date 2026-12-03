import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import {
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppError } from "../src/errors/app-error.js";
import { editDraftSchema } from "../src/modules/assessments/assessment.draft-schema.js";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  course: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  count: vi.fn(),
  versions: vi.fn(),
  versionCount: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  publicationLevel: vi.fn(),
  publicationUnit: vi.fn(),
  publicationAttempts: vi.fn(),
}));
vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: { validateSession: mocks.session },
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

vi.mock("../src/config/envSchema.js", () => ({
  env: {
    WEB_ORIGIN: "http://localhost:3000",
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: { $transaction: mocks.transaction },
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

import { createAdminAssessmentRouter } from "../src/modules/assessments/assessment.routes.js";
import { officialAssessmentsEnabled } from "../src/modules/assessments/assessment.config.js";
import { assessmentListQuerySchema } from "../src/modules/assessments/assessment.schemas.js";
import { assessmentListSelect } from "../src/modules/assessments/assessment.repository.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const courseId = "11111111-1111-4111-8111-111111111111";
const otherCourse = "22222222-2222-4222-8222-222222222222";
const assessmentId = "33333333-3333-4333-8333-333333333333";
const trialUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";
const config = {
  NODE_ENV: "test",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: trialUrl,
  DATABASE_URL: trialUrl,
};
const listing = `/api/v1/admin/courses/${courseId}/assessments`;
const detail = `/api/v1/admin/assessments/${assessmentId}`;
function app(configuration: NodeJS.ProcessEnv = config) {
  const instance = express();
  instance.use(cookieParser());
  instance.use("/api/v1/admin", createAdminAssessmentRouter(configuration));
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}
function adminGet(path: string) {
  return request(app()).get(path).set("Cookie", "kaqchikel_session=synthetic");
}
const row = {
  id: assessmentId,
  courseId,
  levelId: null,
  unitId: null,
  scope: "COURSE",
  status: "DRAFT",
  revision: 1,
  retention: "HIGHEST",
  createdAt: new Date(0),
  publishedVersion: null,
  versions: [{ id: "draft", number: 2, title: "ä k’", sealedAt: null }],
};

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({
    user: { role: "ADMIN", profileType: "OTHER", status: "ACTIVE" },
  });
  mocks.course.mockResolvedValue({ id: courseId });
  mocks.list.mockImplementation(async (args) =>
    args.where.courseId === courseId ? [row] : [],
  );
  mocks.detail.mockResolvedValue(row);
  mocks.count.mockResolvedValue(1);
  mocks.versions.mockResolvedValue([
    { id: "sealed", number: 1, sealedAt: new Date(0) },
  ]);
  mocks.versionCount.mockResolvedValue(1);
  mocks.execute.mockResolvedValue(0);
  // No write methods exist. Unexpected Prisma calls fail instead of reaching a database.
  mocks.transaction.mockImplementation(async (read) =>
    read({
      $executeRaw: mocks.execute,
      course: { findFirst: mocks.course },
      assessment: {
        findMany: mocks.list,
        findUnique: mocks.detail,
        count: mocks.count,
      },
      assessmentVersion: {
        findMany: mocks.versions,
        count: mocks.versionCount,
      },
      courseLevel: {
        findUnique: mocks.publicationLevel,
      },

      courseUnit: {
        findUnique: mocks.publicationUnit,
      },

      assessmentAttempt: {
        count: mocks.publicationAttempts,
      },
    }),
  );
});

describe("official ADMIN GET endpoints with real middleware and mocked I/O", () => {
  it.each([listing, detail])("requires a cookie: %s", async (path) => {
    await request(app()).get(path).expect(401);
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each(["STUDENT", "TEACHER"])(
    "denies USER with profile %s",
    async (profileType) => {
      mocks.session.mockResolvedValue({
        user: { role: "USER", profileType, status: "ACTIVE" },
      });
      for (const path of [listing, detail]) await adminGet(path).expect(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );
  it("propagates invalid/inactive session rejection from existing auth service", async () => {
    mocks.session.mockRejectedValue(
      new AppError(401, "INVALID_SESSION", "Sesión inválida."),
    );
    await adminGet(listing).expect(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each([
    "/api/v1/admin/courses/invalid/assessments",
    "/api/v1/admin/assessments/invalid",
  ])("rejects invalid UUID: %s", async (path) => {
    await adminGet(path).expect(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each([
    "page=0",
    "page=1.2",
    "pageSize=101",
    "status=UNKNOWN",
    "extra=value",
  ])("rejects invalid query %s", async (query) => {
    await adminGet(listing + "?" + query).expect(400);
  });
  it("returns paginated filtered listing and a bounded explicit projection", async () => {
    const response = await adminGet(
      listing + "?page=2&pageSize=5&status=DRAFT",
    ).expect(200);
    expect(response.body).toMatchObject({
      success: true,
      data: [{ id: assessmentId, draftVersion: { title: "ä k’" } }],
      pagination: { page: 2, pageSize: 5, totalItems: 1, totalPages: 1 },
    });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { courseId, status: "DRAFT" },
        skip: 5,
        take: 5,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: assessmentListSelect,
      }),
    );
    expect(mocks.count).toHaveBeenCalledWith({
      where: { courseId, status: "DRAFT" },
    });
    for (const key of [
      "rubric",
      "questions",
      "mediaSnapshot",
      "author",
      "responses",
      "requestHash",
    ]) {
      expect(JSON.stringify(assessmentListSelect)).not.toContain(
        '"' + key + '"',
      );
      expect(JSON.stringify(response.body)).not.toContain('"' + key + '"');
    }
  });
  it("isolates a different course and accepts an empty list", async () => {
    mocks.count.mockResolvedValue(0);
    const response = await adminGet(
      `/api/v1/admin/courses/${otherCourse}/assessments`,
    ).expect(200);
    expect(response.body.data).toEqual([]);
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ where: { courseId: otherCourse } }),
    );
  });
  it("returns 404 for a missing course without querying official tables", async () => {
    mocks.course.mockResolvedValue(null);
    await adminGet(listing).expect(404);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("returns 404 for a missing assessment", async () => {
    mocks.detail.mockResolvedValue(null);
    await adminGet(detail).expect(404);
    expect(mocks.versions).not.toHaveBeenCalled();
  });
  it("separates draft, current published version and paginated sealed history", async () => {
    const response = await adminGet(detail + "?page=2&pageSize=3").expect(200);
    expect(response.body).toMatchObject({
      success: true,
      data: {
        assessment: {
          id: assessmentId,
          draftVersion: { id: "draft" },
          publishedVersion: null,
          publishedVersions: [{ id: "sealed" }],
          versionsPagination: {
            page: 2,
            pageSize: 3,
            totalItems: 1,
            totalPages: 1,
          },
        },
      },
    });
    expect(mocks.versions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { assessmentId, sealedAt: { not: null } },
        skip: 3,
        take: 3,
      }),
    );
    expect(mocks.detail.mock.calls[0]?.[0].select.versions.where).toEqual({
      sealedAt: null,
    });
  });
  it("handles an assessment with no current draft", async () => {
    mocks.detail.mockResolvedValue({ ...row, versions: [] });
    expect(
      (await adminGet(detail).expect(200)).body.data.assessment.draftVersion,
    ).toBeNull();
  });
  it.each([listing, detail])(
    "does only reads in a READ ONLY transaction: %s",
    async (path) => {
      await adminGet(path).expect(200);
      expect(mocks.execute).toHaveBeenCalledTimes(1);
      expect(mocks.execute.mock.calls[0]?.[0].join("")).toBe(
        "SET TRANSACTION READ ONLY",
      );
      expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "ReadCommitted",
      });
    },
  );
  it("sanitizes database failures, never returns an empty success", async () => {
    mocks.list.mockRejectedValue(new Error("private-connection-and-rubric"));
    const response = await adminGet(listing).expect(500);
    expect(response.body.error.code).toBe("ASSESSMENT_READ_FAILED");
    expect(JSON.stringify(response.body)).not.toContain(
      "private-connection-and-rubric",
    );
  });
  it("does not register mutation routes", async () => {
    await request(app()).post(detail).expect(404);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("is disabled by default before auth or official database access", async () => {
    await request(app({})).get(listing).expect(404);
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("preserves existing app routes while official routes are disabled", async () => {
    vi.stubEnv("OFFICIAL_ASSESSMENTS_ENABLED", "");
    const { app: existing } = await import("../src/app.js");
    await request(existing).get(listing).expect(404);
    await request(existing).get("/api/v1/users/me").expect(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it("mounts both GET endpoints in the full app with explicit isolated opt-in", async () => {
    vi.resetModules();
    for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);
    try {
      const { app: existing } = await import("../src/app.js");
      for (const path of [listing, detail]) {
        const response = await request(existing)
          .get(path)
          .set("Cookie", "kaqchikel_session=synthetic")
          .expect(200);
        expect(response.body.success).toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("configuration and schema", () => {
  it("allows explicit isolated opt-in", () =>
    expect(officialAssessmentsEnabled(config)).toBe(true));
  it.each([
    {},
    { ...config, OFFICIAL_ASSESSMENTS_ENABLED: "false" },
    { ...config, NODE_ENV: "development" },
    { ...config, OFFICIAL_TEST_DATABASE_URL: undefined },
    { ...config, OFFICIAL_TEST_ENV: undefined },
    { ...config, DATABASE_URL: "postgresql://main/kaqchikel" },
    ...[
      trialUrl.replace("5433", "5432"),
      trialUrl.replace("localhost", "remote"),
      trialUrl.replace("kaqchikel_ensayo_72a1b2c3:", "postgres:"),
      trialUrl + "?options=x",
      trialUrl.replace("kaqchikel_ensayo_20261119_72a1b2c3", "kaqchikel"),
    ].map((url) => ({
      ...config,
      DATABASE_URL: url,
      OFFICIAL_TEST_DATABASE_URL: url,
    })),
  ])("fails closed outside the isolated configuration", (value) => {
    expect(officialAssessmentsEnabled(value)).toBe(false);
  });
  it("uses bounded defaults", () => {
    expect(assessmentListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
  });
});

const editorPath = `${detail}/editor`;

const questionId = "44444444-4444-4444-8444-444444444444";
const optionA = "55555555-5555-4555-8555-555555555555";
const optionB = "66666666-6666-4666-8666-666666666666";

const decimal = (value: string) => ({
  toString: () => value,
});

const editorDraft = {
  id: "77777777-7777-4777-8777-777777777777",
  number: 2,
  title: "Saludos en Kaqchikel",
  instructions: "Selecciona la respuesta correcta.",
  sealedAt: null,
  passMark: decimal("70"),
  maxAttempts: 2,
  solutionPolicy: "NEVER",
  opensAt: null,
  closesAt: null,
  releaseAt: null,
  algorithm: "official-v1",

  _count: {
    questions: 2,
  },

  questions: [
    {
      id: questionId,
      type: "MULTIPLE_CHOICE",
      position: 0,
      prompt: "¿Qué significa Matyox?",
      feedback: "Significa gracias.",
      weight: decimal("1.2345"),

      options: [
        {
          id: optionA,
          position: 0,
          label: "Gracias",
        },
        {
          id: optionB,
          position: 1,
          label: "Buenos días",
        },
      ],

      rubric: {
        correctOptionKey: optionA,
      },
    },

    {
      id: "88888888-8888-4888-8888-888888888888",
      type: "MULTIPLE_CHOICE",
      position: 1,
      prompt: "Pregunta pendiente de completar",
      feedback: "",
      weight: decimal("0.0001"),
      options: [],
      rubric: {},
    },
  ],
};

const editorRow = {
  ...row,
  scope: "UNIT",
  levelId: "99999999-9999-4999-8999-999999999999",
  unitId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  revision: 3,
  publishedVersionId: null,
  publishedVersion: null,
  versions: [editorDraft],
};

describe("official ADMIN assessment editor", () => {
  beforeEach(() => {
    mocks.detail.mockResolvedValue(editorRow);
  });

  it("returns the complete private draft definition", async () => {
    const response = await adminGet(editorPath).expect(200);

    const assessment = response.body.data.assessment;
    const draft = assessment.draftVersion;

    expect(response.body.success).toBe(true);
    expect(assessment.id).toBe(assessmentId);
    expect(assessment.revision).toBe(3);
    expect(assessment.canEditDraft).toBe(true);
    expect(assessment.publishedVersion).toBeNull();

    expect(draft.title).toBe("Saludos en Kaqchikel");
    expect(draft.passMark).toBe("70");
    expect(draft.maxAttempts).toBe(2);

    expect(draft.questions).toHaveLength(2);
    expect(draft.questions[0].weight).toBe("1.2345");
    expect(draft.questions[1].weight).toBe("0.0001");

    expect(draft.questions[0].options).toHaveLength(2);
    expect(draft.questions[0].rubric.correctOptionKey).toBe(optionA);

    expect(draft.questions[1].options).toEqual([]);
    expect(draft.questions[1].rubric).toEqual({});

    expect(assessment).not.toHaveProperty("versions");

    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("uses a consistent read-only transaction", async () => {
    await adminGet(editorPath).expect(200);

    expect(mocks.execute).toHaveBeenCalledTimes(1);

    expect(mocks.execute.mock.calls[0]?.[0].join("")).toBe(
      "SET TRANSACTION READ ONLY",
    );

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "RepeatableRead",
    });

    expect(mocks.detail).toHaveBeenCalledTimes(1);
    expect(mocks.versions).not.toHaveBeenCalled();
    expect(mocks.versionCount).not.toHaveBeenCalled();
  });

  it("requests ordered questions and options from Prisma", async () => {
    await adminGet(editorPath).expect(200);

    const select = mocks.detail.mock.calls[0]?.[0].select;

    expect(select.versions.where).toEqual({
      sealedAt: null,
    });

    expect(select.versions.take).toBe(1);

    expect(select.versions.select.questions.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(select.versions.select.questions.select.options.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(select.publishedVersion.select).not.toHaveProperty("questions");
  });

  it("allows the editor response to produce a valid PUT payload", async () => {
    const response = await adminGet(editorPath).expect(200);

    const assessment = response.body.data.assessment;
    const draft = assessment.draftVersion;

    const payload = {
      expectedRevision: assessment.revision,
      title: draft.title,
      instructions: draft.instructions,
      passMark: draft.passMark,
      maxAttempts: draft.maxAttempts,
      solutionPolicy: draft.solutionPolicy,
      opensAt: draft.opensAt,
      closesAt: draft.closesAt,
      releaseAt: draft.releaseAt,
      questions: draft.questions,
    };

    const result = editDraftSchema.safeParse(payload);

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.expectedRevision).toBe(3);
      expect(result.data.passMark).toBe("70.00");
      expect(result.data.questions[0]?.weight).toBe("1.2345");
    }
  });

  it.each([
    { status: "DRAFT", hasDraft: true, canEdit: true },
    { status: "PUBLISHED", hasDraft: false, canEdit: false },
    { status: "PUBLISHED", hasDraft: true, canEdit: true },
    { status: "ARCHIVED", hasDraft: true, canEdit: false },
    { status: "ARCHIVED", hasDraft: false, canEdit: false },
  ])(
    "handles $status with draft=$hasDraft",
    async ({ status, hasDraft, canEdit }) => {
      const published = {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        number: 1,
        title: "Versión publicada",
        sealedAt: new Date(0),
        passMark: decimal("70"),
        maxAttempts: 2,
      };

      mocks.detail.mockResolvedValue({
        ...editorRow,
        status,
        publishedVersionId: status === "DRAFT" ? null : published.id,

        publishedVersion: status === "DRAFT" ? null : published,

        versions: hasDraft ? [editorDraft] : [],
      });

      const response = await adminGet(editorPath).expect(200);
      const assessment = response.body.data.assessment;

      expect(assessment.canEditDraft).toBe(canEdit);

      if (hasDraft) {
        expect(assessment.draftVersion.id).toBe(editorDraft.id);
      } else {
        expect(assessment.draftVersion).toBeNull();
      }

      if (status !== "DRAFT") {
        expect(assessment.publishedVersion.id).toBe(published.id);

        expect(assessment.publishedVersion).not.toHaveProperty("questions");
      }
    },
  );

  it("rejects requests without authentication", async () => {
    await request(app()).get(editorPath).expect(401);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each(["STUDENT", "TEACHER"])(
    "denies USER with profile %s",
    async (profileType) => {
      mocks.session.mockResolvedValue({
        user: {
          role: "USER",
          profileType,
          status: "ACTIVE",
        },
      });

      await adminGet(editorPath).expect(403);

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it("returns 404 for an unknown assessment", async () => {
    mocks.detail.mockResolvedValue(null);

    const response = await adminGet(editorPath).expect(404);

    expect(response.body.error.code).toBe("ASSESSMENT_NOT_FOUND");
  });

  it("rejects an invalid UUID", async () => {
    await adminGet("/api/v1/admin/assessments/invalid/editor").expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected query parameters", async () => {
    await adminGet(editorPath + "?page=1").expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("is unavailable when official assessments are disabled", async () => {
    await request(app({})).get(editorPath).expect(404);

    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("sanitizes unexpected database errors", async () => {
    mocks.detail.mockRejectedValue(new Error("private-database-information"));

    const response = await adminGet(editorPath).expect(500);

    expect(response.body.error.code).toBe("ASSESSMENT_READ_FAILED");

    expect(JSON.stringify(response.body)).not.toContain(
      "private-database-information",
    );
  });
});

const previewPath = `${detail}/preview`;

describe("official ADMIN assessment preview", () => {
  beforeEach(() => {
    mocks.detail.mockResolvedValue(editorRow);
  });

  // Preview tests is will be added here.
  it("returns the student-oriented preview definition", async () => {
    const response = await adminGet(previewPath).expect(200);

    const data = response.body.data;
    const preview = data.preview;

    expect(response.body.success).toBe(true);

    expect(data.assessmentId).toBe(assessmentId);
    expect(data.courseId).toBe(courseId);
    expect(data.levelId).toBe(editorRow.levelId);
    expect(data.unitId).toBe(editorRow.unitId);
    expect(data.scope).toBe("UNIT");
    expect(data.status).toBe("DRAFT");
    expect(data.revision).toBe(3);

    expect(preview.versionId).toBe(editorDraft.id);
    expect(preview.versionNumber).toBe(2);
    expect(preview.title).toBe("Saludos en Kaqchikel");
    expect(preview.instructions).toBe(editorDraft.instructions);
    expect(preview.passMark).toBe("70");
    expect(preview.maxAttempts).toBe(2);
    expect(preview.questionCount).toBe(2);

    expect(preview.questions).toHaveLength(2);

    expect(preview.questions[0]).toEqual({
      id: questionId,
      type: "MULTIPLE_CHOICE",
      position: 0,
      prompt: "¿Qué significa Matyox?",
      options: [
        {
          id: optionA,
          position: 0,
          label: "Gracias",
        },
        {
          id: optionB,
          position: 1,
          label: "Buenos días",
        },
      ],
    });

    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("never exposes private correction data", async () => {
    const response = await adminGet(previewPath).expect(200);

    const serialized = JSON.stringify(response.body);

    const forbiddenKeys = [
      "rubric",
      "correctOptionKey",
      "correctOptionId",
      "feedback",
      "weight",
      "mediaSnapshot",
      "requestHash",
      "authorId",
      "responses",
      "attempts",
      "publishedVersion",
      "draftVersion",
    ];

    for (const key of forbiddenKeys) {
      expect(serialized).not.toContain(`"${key}"`);
    }

    expect(serialized).not.toContain("Significa gracias.");
  });

  it("requests only allowed preview fields from Prisma", async () => {
    await adminGet(previewPath).expect(200);

    const select = mocks.detail.mock.calls[0]?.[0].select;

    expect(select.versions.where).toEqual({
      sealedAt: null,
    });

    expect(select.versions.take).toBe(1);

    expect(select.versions.orderBy).toEqual({
      number: "desc",
    });

    const versionSelect = select.versions.select;

    const questionSelect = versionSelect.questions.select;

    const optionSelect = questionSelect.options.select;

    expect(questionSelect).not.toHaveProperty("rubric");
    expect(questionSelect).not.toHaveProperty("feedback");
    expect(questionSelect).not.toHaveProperty("weight");

    expect(optionSelect).toEqual({
      id: true,
      position: true,
      label: true,
    });

    expect(versionSelect.questions.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(questionSelect.options.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(select).not.toHaveProperty("publishedVersion");
  });

  it("uses a consistent read-only transaction", async () => {
    await adminGet(previewPath).expect(200);

    expect(mocks.execute).toHaveBeenCalledTimes(1);

    expect(mocks.execute.mock.calls[0]?.[0].join("")).toBe(
      "SET TRANSACTION READ ONLY",
    );

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "RepeatableRead",
    });

    expect(mocks.detail).toHaveBeenCalledTimes(1);

    expect(mocks.versions).not.toHaveBeenCalled();
    expect(mocks.versionCount).not.toHaveBeenCalled();
  });

  it("allows an empty draft to be previewed", async () => {
    mocks.detail.mockResolvedValue({
      ...editorRow,

      versions: [
        {
          ...editorDraft,
          questions: [],
          _count: {
            questions: 0,
          },
        },
      ],
    });

    const response = await adminGet(previewPath).expect(200);

    const preview = response.body.data.preview;

    expect(preview.questionCount).toBe(0);
    expect(preview.questions).toEqual([]);
  });

  it("previews a new draft of a published assessment", async () => {
    mocks.detail.mockResolvedValue({
      ...editorRow,
      status: "PUBLISHED",
      versions: [editorDraft],
    });

    const response = await adminGet(previewPath).expect(200);

    const data = response.body.data;

    expect(data.status).toBe("PUBLISHED");
    expect(data.preview.versionId).toBe(editorDraft.id);
    expect(data.preview.versionNumber).toBe(2);
  });

  it.each(["DRAFT", "PUBLISHED"])(
    "rejects %s without an editable draft",
    async (status) => {
      mocks.detail.mockResolvedValue({
        ...editorRow,
        status,
        versions: [],
      });

      const response = await adminGet(previewPath).expect(409);

      expect(response.body.error.code).toBe("ASSESSMENT_DRAFT_NOT_FOUND");
    },
  );

  it.each([true, false])(
    "rejects archived assessments with draft=%s",
    async (hasDraft) => {
      mocks.detail.mockResolvedValue({
        ...editorRow,
        status: "ARCHIVED",
        versions: hasDraft ? [editorDraft] : [],
      });

      const response = await adminGet(previewPath).expect(409);

      expect(response.body.error.code).toBe("ASSESSMENT_ARCHIVED");
    },
  );

  it("requires authentication", async () => {
    await request(app()).get(previewPath).expect(401);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each(["STUDENT", "TEACHER"])(
    "denies USER with profile %s",
    async (profileType) => {
      mocks.session.mockResolvedValue({
        user: {
          role: "USER",
          profileType,
          status: "ACTIVE",
        },
      });

      await adminGet(previewPath).expect(403);

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it("returns 404 for an unknown assessment", async () => {
    mocks.detail.mockResolvedValue(null);

    const response = await adminGet(previewPath).expect(404);

    expect(response.body.error.code).toBe("ASSESSMENT_NOT_FOUND");
  });

  it("rejects invalid UUIDs", async () => {
    await adminGet("/api/v1/admin/assessments/invalid/preview").expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected query parameters", async () => {
    await adminGet(previewPath + "?version=2").expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("is unavailable when official assessments are disabled", async () => {
    await request(app({})).get(previewPath).expect(404);

    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("sanitizes unexpected database failures", async () => {
    mocks.detail.mockRejectedValue(
      new Error("private-preview-database-information"),
    );

    const response = await adminGet(previewPath).expect(500);

    expect(response.body.error.code).toBe("ASSESSMENT_READ_FAILED");

    expect(JSON.stringify(response.body)).not.toContain(
      "private-preview-database-information",
    );
  });
});

const publicationValidationPath = `/api/v1/admin/assessments/${assessmentId}/validation`;

const publicationIds = {
  level: "44444444-4444-4444-8444-444444444444",
  unit: "55555555-5555-4555-8555-555555555555",
  version: "66666666-6666-4666-8666-666666666666",
  question: "77777777-7777-4777-8777-777777777777",
  optionA: "88888888-8888-4888-8888-888888888888",
  optionB: "99999999-9999-4999-8999-999999999999",
  published: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

function publicationRow() {
  return {
    id: assessmentId,
    courseId,

    levelId: publicationIds.level,
    unitId: publicationIds.unit,

    scope: "UNIT",
    status: "DRAFT",
    revision: 3,
    retention: "HIGHEST",

    publishedVersionId: null,
    publishedVersion: null,

    versions: [
      {
        id: publicationIds.version,
        sealedAt: null,
        algorithm: "official-v1",

        title: "Evaluación de Kaqchikel",
        instructions: "Selecciona la respuesta correcta.",

        passMark: {
          toString: () => "70",
        },

        maxAttempts: 2,

        opensAt: null,
        closesAt: null,
        releaseAt: null,
        solutionPolicy: "NEVER",

        questions: [
          {
            id: publicationIds.question,
            type: "MULTIPLE_CHOICE",
            position: 0,
            prompt: "¿Qué significa Matyox?",
            feedback: "PRIVATE_CORRECTION_FEEDBACK",

            weight: {
              toString: () => "1.2345",
            },

            rubric: {
              correctOptionKey: publicationIds.optionA,
            },

            mediaId: null,
            mediaSnapshot: null,

            _count: {
              pairs: 0,
            },

            options: [
              {
                id: publicationIds.optionA,
                position: 0,
                label: "Gracias",
              },
              {
                id: publicationIds.optionB,
                position: 1,
                label: "Buenos días",
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("official ADMIN publication validation endpoint", () => {
  beforeEach(() => {
    mocks.detail.mockResolvedValue(publicationRow());

    mocks.publicationLevel.mockResolvedValue({
      courseId,
    });

    mocks.publicationUnit.mockResolvedValue({
      levelId: publicationIds.level,
    });

    mocks.publicationAttempts.mockResolvedValue(0);
  });

  function validationGet() {
    return adminGet(publicationValidationPath);
  }

  function expectValidationIssue(
    body: {
      success: boolean;
      data: {
        valid: boolean;
        issues: unknown[];
      };
    },
    code: string,
    path: string,
  ) {
    expect(body.success).toBe(true);
    expect(body.data.valid).toBe(false);

    expect(body.data.issues).toContainEqual(
      expect.objectContaining({
        code,
        path,
      }),
    );
  }

  it("returns a valid publication diagnosis", async () => {
    const response = await validationGet().expect(200);

    expect(response.body).toEqual({
      success: true,
      data: {
        assessmentId,
        revision: 3,
        draftVersionId: publicationIds.version,
        valid: true,
        issues: [],
      },
    });

    expect(response.headers["cache-control"]).toBe("private, no-store");

    const serialized = JSON.stringify(response.body);

    for (const privateValue of [
      "rubric",
      "correctOptionKey",
      "PRIVATE_CORRECTION_FEEDBACK",
      "questions",
      "options",
      "weight",
      publicationIds.optionA,
    ]) {
      expect(serialized).not.toContain(privateValue);
    }
  });

  it("returns academic issues without publishing", async () => {
    const row = publicationRow();

    row.versions[0]!.questions[0]!.prompt = "";

    mocks.detail.mockResolvedValue(row);

    const response = await validationGet().expect(200);

    expectValidationIssue(
      response.body,
      "QUESTION_PROMPT_REQUIRED",
      "questions[0].prompt",
    );
  });

  it("reports an assessment without an editable draft", async () => {
    mocks.detail.mockResolvedValue({
      ...publicationRow(),
      versions: [],
    });

    const response = await validationGet().expect(200);

    expect(response.body.data.draftVersionId).toBeNull();

    expectValidationIssue(
      response.body,
      "EDITABLE_DRAFT_REQUIRED",
      "draftVersion",
    );

    expect(mocks.publicationAttempts).not.toHaveBeenCalled();
  });

  it("reports multiple editable drafts", async () => {
    const row = publicationRow();

    mocks.detail.mockResolvedValue({
      ...row,
      versions: [
        row.versions[0]!,
        {
          ...row.versions[0]!,
          id: publicationIds.published,
        },
      ],
    });

    const response = await validationGet().expect(200);

    expect(response.body.data.draftVersionId).toBeNull();

    expectValidationIssue(
      response.body,
      "MULTIPLE_EDITABLE_DRAFTS",
      "draftVersion",
    );
  });

  it("reports an archived assessment as invalid", async () => {
    mocks.detail.mockResolvedValue({
      ...publicationRow(),
      status: "ARCHIVED",
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(response.body, "ASSESSMENT_STATUS_INVALID", "status");
  });

  it("rejects a level belonging to another course", async () => {
    mocks.publicationLevel.mockResolvedValue({
      courseId: publicationIds.published,
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(response.body, "ACADEMIC_HIERARCHY_INVALID", "scope");
  });

  it("rejects a unit belonging to another level", async () => {
    mocks.publicationUnit.mockResolvedValue({
      levelId: publicationIds.published,
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(response.body, "ACADEMIC_HIERARCHY_INVALID", "scope");
  });

  it("rejects a missing academic level", async () => {
    mocks.publicationLevel.mockResolvedValue(null);

    const response = await validationGet().expect(200);

    expectValidationIssue(response.body, "ACADEMIC_HIERARCHY_INVALID", "scope");
  });

  it("accepts a published assessment with a valid new draft", async () => {
    mocks.detail.mockResolvedValue({
      ...publicationRow(),

      status: "PUBLISHED",
      publishedVersionId: publicationIds.published,

      publishedVersion: {
        id: publicationIds.published,
        assessmentId,
        sealedAt: new Date("2027-01-01T00:00:00Z"),
      },
    });

    const response = await validationGet().expect(200);

    expect(response.body.data.valid).toBe(true);
    expect(response.body.data.issues).toEqual([]);
  });

  it.each([
    {
      name: "missing published version",
      version: null,
    },
    {
      name: "unsealed published version",
      version: {
        id: publicationIds.published,
        assessmentId,
        sealedAt: null,
      },
    },
    {
      name: "foreign published version",
      version: {
        id: publicationIds.published,
        assessmentId: publicationIds.unit,
        sealedAt: new Date(0),
      },
    },
    {
      name: "inconsistent published version identifier",
      version: {
        id: publicationIds.optionA,
        assessmentId,
        sealedAt: new Date(0),
      },
    },
  ])("rejects $name", async ({ version }) => {
    mocks.detail.mockResolvedValue({
      ...publicationRow(),

      status: "PUBLISHED",
      publishedVersionId: publicationIds.published,
      publishedVersion: version,
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(
      response.body,
      "PUBLISHED_VERSION_INVALID",
      "publishedVersionId",
    );
  });

  it("rejects a DRAFT with a published version pointer", async () => {
    mocks.detail.mockResolvedValue({
      ...publicationRow(),

      publishedVersionId: publicationIds.published,

      publishedVersion: {
        id: publicationIds.published,
        assessmentId,
        sealedAt: new Date(0),
      },
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(
      response.body,
      "PUBLISHED_VERSION_INVALID",
      "publishedVersionId",
    );
  });

  it("rejects a draft containing existing attempts", async () => {
    mocks.publicationAttempts.mockResolvedValue(1);

    const response = await validationGet().expect(200);

    expectValidationIssue(response.body, "DRAFT_HAS_ATTEMPTS", "attempts");
  });

  it("rejects unsupported multimedia and matching pairs", async () => {
    const row = publicationRow();
    const version = row.versions[0]!;
    const question = version.questions[0]!;

    mocks.detail.mockResolvedValue({
      ...row,

      versions: [
        {
          ...version,

          questions: [
            {
              ...question,
              mediaId: publicationIds.published,

              _count: {
                pairs: 1,
              },
            },
          ],
        },
      ],
    });

    const response = await validationGet().expect(200);

    expectValidationIssue(
      response.body,
      "QUESTION_MEDIA_UNSUPPORTED",
      "questions[0].media",
    );

    expectValidationIssue(
      response.body,
      "QUESTION_PAIRS_UNSUPPORTED",
      "questions[0].pairs",
    );
  });

  it("uses one read-only repeatable-read transaction", async () => {
    await validationGet().expect(200);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "RepeatableRead",
    });

    expect(mocks.execute).toHaveBeenCalledTimes(1);

    expect(mocks.execute.mock.calls[0]?.[0].join("")).toBe(
      "SET TRANSACTION READ ONLY",
    );

    expect(mocks.detail).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: assessmentId,
        },
      }),
    );

    const selection = mocks.detail.mock.calls[0]?.[0].select;

    expect(selection.versions.where).toEqual({
      sealedAt: null,
    });

    expect(selection.versions.take).toBe(2);

    expect(selection.versions.select.questions.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(selection.versions.select.questions.select.options.orderBy).toEqual([
      { position: "asc" },
      { id: "asc" },
    ]);

    expect(mocks.publicationLevel).toHaveBeenCalledWith({
      where: {
        id: publicationIds.level,
      },
      select: {
        courseId: true,
      },
    });

    expect(mocks.publicationUnit).toHaveBeenCalledWith({
      where: {
        id: publicationIds.unit,
      },
      select: {
        levelId: true,
      },
    });

    expect(mocks.publicationAttempts).toHaveBeenCalledWith({
      where: {
        versionId: publicationIds.version,
      },
    });
  });

  it("returns 404 for a missing assessment", async () => {
    mocks.detail.mockResolvedValue(null);

    const response = await validationGet().expect(404);

    expect(response.body.error.code).toBe("ASSESSMENT_NOT_FOUND");

    expect(mocks.publicationLevel).not.toHaveBeenCalled();

    expect(mocks.publicationUnit).not.toHaveBeenCalled();

    expect(mocks.publicationAttempts).not.toHaveBeenCalled();
  });

  it("requires authentication", async () => {
    await request(app()).get(publicationValidationPath).expect(401);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each(["STUDENT", "TEACHER"])(
    "rejects USER with profile %s",
    async (profileType) => {
      mocks.session.mockResolvedValue({
        user: {
          role: "USER",
          profileType,
          status: "ACTIVE",
        },
      });

      await validationGet().expect(403);

      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects an invalid assessment UUID", async () => {
    await adminGet("/api/v1/admin/assessments/invalid/validation").expect(400);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected query parameters", async () => {
    await adminGet(publicationValidationPath + "?includeRubric=true").expect(
      400,
    );

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("is unavailable when the official module is disabled", async () => {
    await request(app({})).get(publicationValidationPath).expect(404);

    expect(mocks.session).not.toHaveBeenCalled();

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("sanitizes database errors during validation", async () => {
    mocks.publicationLevel.mockRejectedValue(
      new Error("PRIVATE_DATABASE_DIAGNOSTIC"),
    );

    const response = await validationGet().expect(500);

    expect(response.body.error.code).toBe("ASSESSMENT_READ_FAILED");

    expect(JSON.stringify(response.body)).not.toContain(
      "PRIVATE_DATABASE_DIAGNOSTIC",
    );
  });
});
