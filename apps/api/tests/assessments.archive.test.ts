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
import {
  archiveAssessmentSchema,
  archiveAssessmentQuerySchema,
} from "../src/modules/assessments/assessment.archive-schema.js";
import { archiveAssessment } from "../src/modules/assessments/assessment.archive-repository.js";
import { createAdminAssessmentRouter } from "../src/modules/assessments/assessment.routes.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  lock: vi.fn(),
  source: vi.fn(),
  update: vi.fn(),
  audit: vi.fn(),
  execute: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  count: vi.fn(),
  course: vi.fn(),
  versions: vi.fn(),
  versionCount: vi.fn(),
  forbiddenWrite: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: { $transaction: m.transaction },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: { validateSession: m.session },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    NODE_ENV: "test",
    SESSION_DURATION_DAYS: 7,
    WEB_ORIGIN: "http://localhost:3000",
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

const id = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const sourceId = "33333333-3333-4333-8333-333333333333";
const courseId = "44444444-4444-4444-8444-444444444444";
const draftId = "55555555-5555-4555-8555-555555555555";
const reason = "Evaluación sustituida por una nueva planificación académica.";
const input = { expectedRevision: 7, reason };
const parent = {
  id,
  status: "PUBLISHED",
  revision: 7,
  scope: "UNIT",
  retention: "HIGHEST",
  publishedVersionId: sourceId,
};
const archived = {
  id,
  status: "ARCHIVED",
  revision: 8,
  publishedVersionId: sourceId,
};
const forbidden = {
  create: m.forbiddenWrite,
  createMany: m.forbiddenWrite,
  update: m.forbiddenWrite,
  updateMany: m.forbiddenWrite,
  delete: m.forbiddenWrite,
  deleteMany: m.forbiddenWrite,
  upsert: m.forbiddenWrite,
};
const tx = {
  $queryRaw: m.lock,
  $executeRaw: m.execute,
  assessment: {
    update: m.update,
    findUnique: m.detail,
    findMany: m.list,
    count: m.count,
  },
  assessmentVersion: {
    ...forbidden,
    findFirst: m.source,
    findMany: m.versions,
    count: m.versionCount,
  },
  auditLog: { create: m.audit },
  course: { findFirst: m.course },
  assessmentQuestion: forbidden,
  assessmentOption: forbidden,
  assessmentMatchingPair: forbidden,
  assessmentAttempt: forbidden,
  assessmentResponse: forbidden,
  assessmentSubmission: forbidden,
  assessmentItemResult: forbidden,
  assessmentGradeReview: forbidden,
  lessonProgress: forbidden,
};
function locks(row: object | null = parent, actor = true) {
  m.lock
    .mockReset()
    .mockResolvedValueOnce(actor ? [{ id: actorId }] : [])
    .mockResolvedValueOnce(row ? [row] : []);
}
function noWrites() {
  expect(m.update).not.toHaveBeenCalled();
  expect(m.audit).not.toHaveBeenCalled();
  expect(m.forbiddenWrite).not.toHaveBeenCalled();
}

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== m.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: " + "Prisma no está correctamente simulado.",
    );
  }
});

beforeEach(() => {
  vi.resetAllMocks();
  m.transaction.mockImplementation(
    async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  );
  locks();
  m.source.mockResolvedValue({ id: sourceId });
  m.update.mockResolvedValue(archived);
  m.audit.mockResolvedValue({ id: "audit" });
  m.forbiddenWrite.mockImplementation(() => {
    throw new Error("Unexpected historical write");
  });
  m.session.mockResolvedValue({
    sessionId: "synthetic",
    expiresAt: new Date("2099-01-01"),
    user: {
      id: actorId,
      role: "ADMIN",
      profileType: "OTHER",
      status: "ACTIVE",
    },
  });
});

describe("C5 strict archive contract", () => {
  it.each([1, 7, 2147483646])("accepts revision %s", (expectedRevision) => {
    expect(
      archiveAssessmentSchema.parse({ ...input, expectedRevision }),
    ).toEqual({ ...input, expectedRevision });
  });
  it.each([
    undefined,
    0,
    -1,
    1.5,
    "7",
    true,
    null,
    2147483647,
    Number.MAX_SAFE_INTEGER,
    NaN,
    Infinity,
  ])("rejects invalid revision %s", (expectedRevision) => {
    expect(
      archiveAssessmentSchema.safeParse({ ...input, expectedRevision }).success,
    ).toBe(false);
  });
  it.each([
    undefined,
    null,
    false,
    5,
    [],
    {},
    "",
    " \t\r\n ",
    "x".repeat(1001),
    "a\u0000b",
    "a\uD800b",
    "a\uDC00b",
  ])("rejects invalid reason case %#", (reason) => {
    expect(
      archiveAssessmentSchema.safeParse({ ...input, reason }).success,
    ).toBe(false);
  });
  it.each([
    "x",
    "x".repeat(1000),
    "ä ë ï ö ü tz’ ch’ k’ q’ b’ t’",
    "😀",
    "a  b\nc",
  ])("preserves valid reason case %#", (reason) => {
    expect(archiveAssessmentSchema.parse({ ...input, reason }).reason).toBe(
      reason,
    );
  });
  it("trims before length validation without folding interior text or Unicode", () => {
    expect(
      archiveAssessmentSchema.parse({
        ...input,
        reason: " \t" + reason + "\r\n",
      }).reason,
    ).toBe(reason);
    expect(
      archiveAssessmentSchema.parse({
        ...input,
        reason: " " + "x".repeat(1000) + " ",
      }).reason,
    ).toHaveLength(1000);
    const decomposed = "a\u0308";
    expect(
      archiveAssessmentSchema.parse({
        ...input,
        reason: " " + decomposed + " ",
      }).reason,
    ).toBe(decomposed);
  });
  it.each([
    "actorId",
    "status",
    "archivedAt",
    "publishedVersionId",
    "questions",
  ])("rejects unknown property %s", (field) => {
    expect(
      archiveAssessmentSchema.safeParse({ ...input, [field]: "extra" }).success,
    ).toBe(false);
  });
  it.each([null, [], "invalid", 3])("rejects non-object body %#", (body) => {
    expect(archiveAssessmentSchema.safeParse(body).success).toBe(false);
  });
  it("accepts only an empty query", () => {
    expect(archiveAssessmentQuerySchema.parse({})).toEqual({});
    expect(
      archiveAssessmentQuerySchema.safeParse({ force: "true" }).success,
    ).toBe(false);
  });
});

describe("C5 transaction orchestration (mock I/O, not SQL rollback proof)", () => {
  it("locks actor then parent, checks source and writes once under ReadCommitted", async () => {
    expect(await archiveAssessment(id, actorId, input)).toEqual(archived);
    expect(m.transaction).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      { isolationLevel: "ReadCommitted" },
    );
    expect(m.lock).toHaveBeenCalledTimes(2);
    const [actorSql, actorParameter] = m.lock.mock.calls[0]!;
    const [parentSql, parentParameter] = m.lock.mock.calls[1]!;
    expect(actorSql.join("?")).toMatch(
      /role = 'ADMIN' AND status = 'ACTIVE'\s+FOR SHARE/,
    );
    expect(actorParameter).toBe(actorId);
    expect(parentSql.join("?")).toMatch(/WHERE id = \?::uuid FOR UPDATE/);
    expect(parentParameter).toBe(id);
    expect(m.source).toHaveBeenCalledExactlyOnceWith({
      where: { id: sourceId, assessmentId: id, sealedAt: { not: null } },
      select: { id: true },
    });
    const order = [
      ...m.lock.mock.invocationCallOrder,
      ...m.source.mock.invocationCallOrder,
      ...m.update.mock.invocationCallOrder,
      ...m.audit.mock.invocationCallOrder,
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it("changes only state/revision and audits the exact transition with normalized reason", async () => {
    await archiveAssessment(
      id,
      actorId,
      archiveAssessmentSchema.parse({ ...input, reason: " " + reason + " " }),
    );
    expect(m.update).toHaveBeenCalledExactlyOnceWith({
      where: {
        id,
        revision: 7,
        status: "PUBLISHED",
        publishedVersionId: sourceId,
      },
      data: { status: "ARCHIVED", revision: { increment: 1 } },
      select: {
        id: true,
        status: true,
        revision: true,
        publishedVersionId: true,
      },
    });
    expect(m.audit).toHaveBeenCalledExactlyOnceWith({
      data: {
        actorUserId: actorId,
        action: "ASSESSMENT_ARCHIVED",
        entityType: "Assessment",
        entityId: id,
        oldValues: {
          status: "PUBLISHED",
          revision: 7,
          publishedVersionId: sourceId,
        },
        newValues: {
          status: "ARCHIVED",
          revision: 8,
          publishedVersionId: sourceId,
          reason,
        },
      },
      select: { id: true },
    });
  });
  it("does not write historical versions, existing draft, attempts, results or progress", async () => {
    await archiveAssessment(id, actorId, input);
    expect(m.forbiddenWrite).not.toHaveBeenCalled();
    expect(m.execute).not.toHaveBeenCalled();
    expect(m.source).toHaveBeenCalledTimes(1);
    expect(m.versions).not.toHaveBeenCalled();
  });
  it("does not require publishable content, future dates or published ancestors to withdraw", async () => {
    await archiveAssessment(id, actorId, input);
    expect(m.course).not.toHaveBeenCalled();
    expect(m.source.mock.calls[0]![0].select).toEqual({ id: true });
    expect(m.lock).toHaveBeenCalledTimes(2);
  });
  it.each(["missing", "USER", "DISABLED", "PENDING"])(
    "rejects actor filtered by the SQL predicate: %s",
    async () => {
      locks(parent, false);
      await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject(
        { code: "INSUFFICIENT_PERMISSIONS" },
      );
      expect(m.lock).toHaveBeenCalledTimes(1);
      expect(m.lock.mock.calls[0]![0].join("")).toContain(
        "role = 'ADMIN' AND status = 'ACTIVE'",
      );
      noWrites();
    },
  );
  it("rejects absent parent", async () => {
    locks(null);
    await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject({
      code: "ASSESSMENT_NOT_FOUND",
    });
    noWrites();
  });
  it("checks revision before state or source, including a repeated archival request", async () => {
    locks({ ...parent, status: "ARCHIVED", revision: 8 });
    await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject({
      code: "ASSESSMENT_REVISION_CONFLICT",
    });
    expect(m.source).not.toHaveBeenCalled();
    noWrites();
  });
  it.each([
    { status: "DRAFT" },
    { status: "ARCHIVED" },
    { scope: "COURSE" },
    { scope: "LEVEL" },
    { retention: "LATEST" },
  ])("rejects incompatible pilot state %#", async (patch) => {
    locks({ ...parent, ...patch });
    await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject({
      code: "ASSESSMENT_ARCHIVE_NOT_ALLOWED",
    });
    expect(m.source).not.toHaveBeenCalled();
    noWrites();
  });
  it("rejects a null published pointer", async () => {
    locks({ ...parent, publishedVersionId: null });
    await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject({
      code: "ASSESSMENT_ARCHIVE_SOURCE_INVALID",
    });
    expect(m.source).not.toHaveBeenCalled();
    noWrites();
  });
  it.each([
    null,
    { id: sourceId, assessmentId: courseId, sealedAt: new Date() },
    { id: sourceId, assessmentId: id, sealedAt: null },
  ])(
    "rejects missing/foreign/unsealed source through the exact query predicate %#",
    async (row) => {
      m.source.mockImplementation(async ({ where }) =>
        row &&
        row.id === where.id &&
        row.assessmentId === where.assessmentId &&
        where.sealedAt.not === null &&
        row.sealedAt !== null
          ? { id: row.id }
          : null,
      );
      await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject(
        { code: "ASSESSMENT_ARCHIVE_SOURCE_INVALID" },
      );
      noWrites();
    },
  );
  it("propagates late audit failure out of the single transaction", async () => {
    const failure = new Error("synthetic audit failure");
    m.audit.mockRejectedValue(failure);
    await expect(archiveAssessment(id, actorId, input)).rejects.toBe(failure);
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.transaction).toHaveBeenCalledTimes(1);
    expect(m.forbiddenWrite).not.toHaveBeenCalled();
  });
  it("does not audit after a conditional update conflict", async () => {
    m.update.mockRejectedValue({ code: "P2025" });
    await expect(archiveAssessment(id, actorId, input)).rejects.toMatchObject({
      code: "P2025",
    });
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("does not return success before transaction commit resolves", async () => {
    const failure = new Error("synthetic commit failure");
    m.transaction.mockImplementationOnce(async (work) => {
      await work(tx);
      throw failure;
    });
    await expect(archiveAssessment(id, actorId, input)).rejects.toBe(failure);
  });
});

const trial =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";
const config = {
  NODE_ENV: "test",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: trial,
  DATABASE_URL: trial,
};
function app(configuration: NodeJS.ProcessEnv = config) {
  const instance = express();
  instance.use(express.json());
  instance.use(cookieParser());
  instance.use("/api/v1/admin", createAdminAssessmentRouter(configuration));
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}
const base = "/api/v1/admin/assessments/" + id;
function post(path = base + "/archive") {
  return request(app())
    .post(path)
    .set("Origin", "http://localhost:3000")
    .set("Cookie", "kaqchikel_session=synthetic");
}
describe("C5 HTTP with real middleware and mocked session/Prisma", () => {
  it("returns only operation metadata; trims reason into the private audit", async () => {
    const response = await post()
      .send({ ...input, reason: " \t" + reason + "\n" })
      .expect(200);
    expect(response.body).toEqual({ success: true, data: archived });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(m.audit.mock.calls[0]![0].data.newValues.reason).toBe(reason);
    expect(JSON.stringify(response.body)).not.toMatch(
      /reason|rubric|correctOption|password|questions|students/,
    );
  });
  it("rejects absent session", async () => {
    const response = await request(app())
      .post(base + "/archive")
      .set("Origin", "http://localhost:3000")
      .send(input)
      .expect(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("rejects invalid session", async () => {
    m.session.mockRejectedValue(
      new AppError(401, "INVALID_SESSION", "Sesión inválida."),
    );
    await post().send(input).expect(401);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each(["STUDENT", "TEACHER"])(
    "denies USER with profile %s",
    async (profileType) => {
      m.session.mockResolvedValue({
        user: { id: actorId, role: "USER", profileType, status: "ACTIVE" },
      });
      await post().send(input).expect(403);
      expect(m.transaction).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, "https://foreign.example.invalid", "null"])(
    "rejects missing/untrusted Origin %# before auth",
    async (origin) => {
      const req = request(app())
        .post(base + "/archive")
        .set("Cookie", "kaqchikel_session=synthetic");
      if (origin !== undefined) req.set("Origin", origin);
      const res = await req.send(input).expect(403);
      expect(res.body.error.code).toBe("CSRF_ORIGIN_DENIED");
      expect(m.session).not.toHaveBeenCalled();
      expect(m.transaction).not.toHaveBeenCalled();
    },
  );
  it("rejects cross-site Fetch Metadata even with the expected Origin", async () => {
    await post().set("Sec-Fetch-Site", "cross-site").send(input).expect(403);
    expect(m.session).not.toHaveBeenCalled();
  });
  it("rejects malformed UUID", async () => {
    await post("/api/v1/admin/assessments/invalid/archive")
      .send(input)
      .expect(400);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { expectedRevision: 7 },
    { ...input, reason: "  " },
    { ...input, reason: 3 },
    { ...input, reason: "a\u0000b" },
    { ...input, reason: "\uD800" },
    { ...input, reason: "x".repeat(1001) },
    { ...input, actorId },
    { ...input, expectedRevision: "7" },
  ])("rejects invalid body case %# without transactions", async (body) => {
    await post().send(body).expect(400);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("rejects unexpected query", async () => {
    await post(base + "/archive?force=true")
      .send(input)
      .expect(400);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { ...config, OFFICIAL_ASSESSMENTS_ENABLED: "false" },
    {
      ...config,
      DATABASE_URL: trial.replace(
        "/kaqchikel_ensayo_20261119_72a1b2c3",
        "/kaqchikel",
      ),
      OFFICIAL_TEST_DATABASE_URL: trial.replace(
        "/kaqchikel_ensayo_20261119_72a1b2c3",
        "/kaqchikel",
      ),
    },
  ])(
    "does not register route without authorized isolated opt-in %#",
    async (cfg) => {
      await request(app(cfg))
        .post(base + "/archive")
        .send(input)
        .expect(404);
      expect(m.session).not.toHaveBeenCalled();
      expect(m.transaction).not.toHaveBeenCalled();
    },
  );
  it.each([
    { row: null, status: 404, code: "ASSESSMENT_NOT_FOUND" },
    {
      row: { ...parent, revision: 8 },
      status: 409,
      code: "ASSESSMENT_REVISION_CONFLICT",
    },
    {
      row: { ...parent, status: "DRAFT" },
      status: 409,
      code: "ASSESSMENT_ARCHIVE_NOT_ALLOWED",
    },
    {
      row: { ...parent, status: "ARCHIVED" },
      status: 409,
      code: "ASSESSMENT_ARCHIVE_NOT_ALLOWED",
    },
    {
      row: { ...parent, publishedVersionId: null },
      status: 409,
      code: "ASSESSMENT_ARCHIVE_SOURCE_INVALID",
    },
  ])("preserves domain error $code", async ({ row, status, code }) => {
    locks(row);
    const response = await post().send(input).expect(status);
    expect(response.body.error.code).toBe(code);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    noWrites();
  });
  it("rejects actor disabled between session validation and transaction", async () => {
    locks(parent, false);
    const res = await post().send(input).expect(403);
    expect(res.body.error.code).toBe("INSUFFICIENT_PERMISSIONS");
    noWrites();
  });
  it.each(["P2002", "P2034", "P2025"])(
    "maps recognized Prisma conflict %s",
    async (code) => {
      m.update.mockRejectedValue({ code, message: "private SQL diagnostic" });
      const response = await post().send(input).expect(409);
      expect(response.body.error.code).toBe("ASSESSMENT_ARCHIVE_CONFLICT");
      expect(JSON.stringify(response.body)).not.toContain(
        "private SQL diagnostic",
      );
      expect(m.audit).not.toHaveBeenCalled();
    },
  );
  it.each(["P2003", "P2010", "23514", "unknown"])(
    "does not misclassify unexpected error %s",
    async (code) => {
      m.audit.mockRejectedValue({
        code,
        message: "private audit SQL diagnostic",
      });
      const response = await post().send(input).expect(500);
      expect(response.body.error.code).toBe("ASSESSMENT_ARCHIVE_FAILED");
      expect(JSON.stringify(response.body)).not.toContain(
        "private audit SQL diagnostic",
      );
    },
  );
});

describe("C5 archived administration regression with real services", () => {
  const draftBody = {
    expectedRevision: 7,
    title: "Conservado",
    instructions: "",
    passMark: "70.00",
    maxAttempts: 2,
    solutionPolicy: "NEVER",
    opensAt: null,
    closesAt: null,
    releaseAt: null,
    questions: [],
  };
  it.each(["draft", "publish", "versions"])(
    "rejects later %s mutations before content writes",
    async (operation) => {
      locks({ ...parent, status: "ARCHIVED" });
      const req =
        operation === "draft"
          ? request(app()).put(base + "/draft")
          : request(app()).post(base + "/" + operation);
      const res = await req
        .set("Origin", "http://localhost:3000")
        .set("Cookie", "kaqchikel_session=synthetic")
        .send(operation === "draft" ? draftBody : { expectedRevision: 7 })
        .expect(409);
      expect(res.body.error.code).toBe(
        operation === "versions"
          ? "ASSESSMENT_VERSION_NOT_ALLOWED"
          : "ASSESSMENT_NOT_EDITABLE",
      );
      expect(m.lock).toHaveBeenCalledTimes(2);
      expect(m.source).not.toHaveBeenCalled();
      noWrites();
    },
  );
  it("lists archived records using the existing status filter", async () => {
    m.course.mockResolvedValue({ id: courseId });
    m.count.mockResolvedValue(1);
    m.list.mockResolvedValue([
      { ...archived, courseId, versions: [{ id: draftId, sealedAt: null }] },
    ]);
    const response = await request(app())
      .get("/api/v1/admin/courses/" + courseId + "/assessments?status=ARCHIVED")
      .set("Cookie", "kaqchikel_session=synthetic")
      .expect(200);
    expect(response.body.data[0]).toMatchObject({
      status: "ARCHIVED",
      draftVersion: { id: draftId },
    });
    expect(m.list.mock.calls[0]![0].where).toEqual({
      courseId,
      status: "ARCHIVED",
    });
    expect(m.execute.mock.calls[0]![0].join("")).toContain(
      "SET TRANSACTION READ ONLY",
    );
    noWrites();
  });
  it("returns sealed history and retained draft in the existing detail contract", async () => {
    const published = {
      id: sourceId,
      number: 1,
      sealedAt: new Date("2026-11-01"),
    };
    m.detail.mockResolvedValue({
      ...archived,
      publishedVersion: published,
      versions: [{ id: draftId, number: 2, sealedAt: null }],
    });
    m.versionCount.mockResolvedValue(1);
    m.versions.mockResolvedValue([published]);
    const response = await request(app())
      .get(base)
      .set("Cookie", "kaqchikel_session=synthetic")
      .expect(200);
    expect(response.body.data.assessment).toMatchObject({
      status: "ARCHIVED",
      publishedVersion: { id: sourceId },
      draftVersion: { id: draftId },
      publishedVersions: [{ id: sourceId }],
    });
    expect(m.detail.mock.calls[0]![0].where).toEqual({ id });
    expect(m.versions.mock.calls[0]![0].where).toEqual({
      assessmentId: id,
      sealedAt: { not: null },
    });
    expect(JSON.stringify(m.detail.mock.calls[0]![0].select)).not.toMatch(
      /rubric|responses|students/,
    );
    noWrites();
  });
});
