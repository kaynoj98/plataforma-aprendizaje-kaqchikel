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

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  query: vi.fn(),
  assessment: vi.fn(),
  version: vi.fn(),
  audit: vi.fn(),
  env: { NODE_ENV: "test", WEB_ORIGIN: "http://localhost:3000" },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: { $transaction: mocks.transaction },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: { validateSession: mocks.session },
}));

vi.mock("../src/config/env.js", () => ({ env: mocks.env }));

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
import { createAssessmentSchema } from "../src/modules/assessments/assessment.schemas.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const courseId = "11111111-1111-4111-8111-111111111111";
const levelId = "22222222-2222-4222-8222-222222222222";
const unitId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const url = "/api/v1/admin/courses/" + courseId + "/assessments";
const trial =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";
const enabled = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  DATABASE_URL: trial,
  OFFICIAL_TEST_DATABASE_URL: trial,
};
const input = {
  scope: "UNIT",
  levelId,
  unitId,
  title: "Saludos ä k’",
  instructions: "Instrucciones ë q’",
};
let committed: string[];
let pending: string[];
function app(config: NodeJS.ProcessEnv = enabled) {
  const instance = express();
  instance.use(express.json());
  instance.use(cookieParser());
  instance.use("/api/v1/admin", createAdminAssessmentRouter(config));
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}
function post(body: unknown = input, path = url) {
  return request(app())
    .post(path)
    .set("Origin", "http://localhost:3000")
    .set("Cookie", "kaqchikel_session=synthetic")
    .send(body as object);
}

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
  vi.resetAllMocks();
  committed = [];
  pending = [];
  mocks.env.WEB_ORIGIN = "http://localhost:3000";
  mocks.session.mockResolvedValue({
    user: {
      id: actorId,
      role: "ADMIN",
      status: "ACTIVE",
      profileType: "OTHER",
    },
  });
  mocks.query.mockResolvedValue([{ id: "found" }]);
  mocks.assessment.mockImplementation(async (args) => {
    pending.push("assessment");
    return { id: "created-assessment", ...args.data, createdAt: new Date(0) };
  });
  mocks.version.mockImplementation(async (args) => {
    pending.push("version");
    return { id: "created-version", ...args.data, _count: { questions: 0 } };
  });
  mocks.audit.mockImplementation(async () => {
    pending.push("audit");
    return { id: "audit" };
  });
  // Transaction double verifies orchestration only, not PostgreSQL rollback semantics.
  mocks.transaction.mockImplementation(async (action) => {
    pending = [];
    try {
      const result = await action({
        $queryRaw: mocks.query,
        assessment: { create: mocks.assessment },
        assessmentVersion: { create: mocks.version },
        auditLog: { create: mocks.audit },
      });
      committed.push(...pending);
      return result;
    } finally {
      pending = [];
    }
  });
});

describe("B1 ADMIN creation with mocked I/O", () => {
  it("creates one draft and audit atomically with pilot defaults", async () => {
    const response = await post().expect(201);
    expect(response.body).toMatchObject({
      success: true,
      data: {
        id: "created-assessment",
        draftVersionId: "created-version",
        revision: 1,
        status: "DRAFT",
        scope: "UNIT",
        retention: "HIGHEST",
        publishedVersionId: null,
        draftVersion: {
          number: 1,
          passMark: "70.00",
          maxAttempts: 2,
          sealedAt: null,
          solutionPolicy: "NEVER",
          opensAt: null,
          closesAt: null,
          releaseAt: null,
          title: input.title,
          instructions: input.instructions,
          algorithm: "official-v1",
          _count: { questions: 0 },
        },
      },
    });
    expect(committed).toEqual(["assessment", "version", "audit"]);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "ReadCommitted",
    });
    expect(mocks.assessment.mock.calls[0]?.[0].data.authorId).toBe(actorId);
    expect(mocks.version.mock.calls[0]?.[0].data.assessmentId).toBe(
      "created-assessment",
    );
    expect(mocks.audit.mock.calls[0]?.[0].data).toMatchObject({
      actorUserId: actorId,
      action: "ASSESSMENT_CREATED",
      entityId: "created-assessment",
    });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
  it("locks active actor and complete hierarchy in order before creating", async () => {
    await post().expect(201);
    expect(mocks.query).toHaveBeenCalledTimes(4);
    const calls = mocks.query.mock.calls;
    expect(calls[0]?.[0].join("")).toContain(
      "role='ADMIN' AND status='ACTIVE'",
    );
    expect(calls[1]?.slice(1)).toEqual([courseId]);
    expect(calls[2]?.slice(1)).toEqual([levelId, courseId]);
    expect(calls[3]?.slice(1)).toEqual([unitId, levelId]);
    for (const call of calls) expect(call[0].join("")).toContain("FOR SHARE");
    expect(
      mocks.query.mock.invocationCallOrder[3]! <
        mocks.assessment.mock.invocationCallOrder[0]!,
    ).toBe(true);
  });
  it.each(["STUDENT", "TEACHER"])("rejects USER/%s", async (profileType) => {
    mocks.session.mockResolvedValue({
      user: { id: actorId, role: "USER", profileType },
    });
    await post().expect(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects absent session on an allowed-origin request", async () => {
    await request(app())
      .post(url)
      .set("Origin", "http://localhost:3000")
      .send(input)
      .expect(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects an invalid course UUID", async () => {
    await post(input, "/api/v1/admin/courses/invalid/assessments").expect(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each([
    [0, 403, "INSUFFICIENT_PERMISSIONS"],
    [1, 404, "COURSE_NOT_FOUND"],
    [2, 404, "LEVEL_NOT_FOUND"],
    [3, 404, "UNIT_NOT_FOUND"],
  ] as const)(
    "rejects missing/unavailable hierarchy or actor at %s",
    async (index, status, code) => {
      for (let i = 0; i < index; i++)
        mocks.query.mockResolvedValueOnce([{ id: "found" }]);
      mocks.query.mockResolvedValueOnce([]);
      const response = await post().expect(status);
      expect(response.body.error.code).toBe(code);
      expect(mocks.assessment).not.toHaveBeenCalled();
      expect(committed).toEqual([]);
    },
  );
  it.each([
    { scope: "COURSE" },
    { scope: "LEVEL" },
    { levelId: "bad" },
    { unitId: "bad" },
    { title: "" },
    { title: " ".repeat(5) },
    { title: "x".repeat(201) },
    { instructions: "x".repeat(5001) },
    { maxAttempts: 3 },
    { passMark: "60" },
    { retention: "LATEST" },
    { status: "PUBLISHED" },
    { sealedAt: "2026-01-01T00:00:00Z" },
    { authorId: actorId },
    { questions: [] },
    { questions: [{ type: "IMAGE_RECOGNITION" }] },
    { mediaId: unitId },
    { algorithm: "other" },
    { unknown: true },
    { solutionPolicy: "AFTER_RELEASE" },
    { releaseAt: "2026-01-01T00:00:00Z" },
    { opensAt: "invalid" },
    { opensAt: "2026-01-02T00:00:00Z", closesAt: "2026-01-01T00:00:00Z" },
    { opensAt: "2026-01-01T00:00:00Z", closesAt: "2026-01-01T00:00:00Z" },
    {
      solutionPolicy: "AFTER_RELEASE",
      closesAt: "2026-01-02T00:00:00Z",
      releaseAt: "2026-01-01T00:00:00Z",
    },
  ])("rejects invalid/unrecognized creation fields", async (change) => {
    await post({ ...input, ...change }).expect(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("accepts consistent release dates using the existing SQL policy", async () => {
    await post({
      ...input,
      solutionPolicy: "AFTER_RELEASE",
      opensAt: "2026-12-01T08:00:00-06:00",
      closesAt: "2026-12-02T08:00:00-06:00",
      releaseAt: "2026-12-02T08:00:00-06:00",
    }).expect(201);
    const data = mocks.version.mock.calls[0]?.[0].data;
    expect(data.closesAt).toEqual(data.releaseAt);
    expect(data.closesAt).toBeInstanceOf(Date);
  });
  it.each(["version", "audit"] as const)(
    "fails without committing when %s fails",
    async (stage) => {
      mocks[stage].mockRejectedValueOnce(
        new Error("private-database-diagnostic"),
      );
      const response = await post().expect(500);
      expect(response.body.error.code).toBe("ASSESSMENT_CREATE_FAILED");
      expect(JSON.stringify(response.body)).not.toContain(
        "private-database-diagnostic",
      );
      expect(committed).toEqual([]);
      if (stage === "version") expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it("does not return 201 when the transaction rejects at commit", async () => {
    const execute = mocks.transaction.getMockImplementation()!;
    mocks.transaction.mockImplementationOnce(async (action) => {
      await execute(action);
      committed = []; // Simulated rollback at commit.
      throw new Error("commit rejected");
    });
    await post().expect(500);
    expect(committed).toEqual([]);
  });
  it("keeps the route absent without opt-in", async () => {
    await request(app({}))
      .post(url)
      .set("Origin", "http://localhost:3000")
      .send(input)
      .expect(404);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("scoped Origin protection", () => {
  it.each([
    undefined,
    "null",
    "https://attacker.invalid",
    "http://localhost:3001",
    "http://localhost:3000.attacker.invalid",
    "http://localhost:3000/path",
    "http://localhost:3000, https://attacker.invalid",
  ])("rejects missing or untrusted origin", async (origin) => {
    const req = request(app())
      .post(url)
      .set("Cookie", "kaqchikel_session=synthetic");
    if (origin !== undefined) req.set("Origin", origin);
    const response = await req.send(input).expect(403);
    expect(response.body.error.code).toBe("CSRF_ORIGIN_DENIED");
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects contradictory cross-site fetch metadata", async () => {
    await post().set("Sec-Fetch-Site", "cross-site").expect(403);
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("does not trust Referer when Origin is absent", async () => {
    await request(app())
      .post(url)
      .set("Referer", "http://localhost:3000/admin")
      .send(input)
      .expect(403);
  });
  it.each([
    "*",
    "invalid",
    "https://user:secret@example.invalid",
    "http://localhost:3000/path",
  ])(
    "fails closed for invalid allowed-origin configuration",
    async (configured) => {
      mocks.env.WEB_ORIGIN = configured;
      await post().expect(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );
  it("preserves Kaqchikel text and rejects ambiguous submillisecond windows after conversion", () => {
    expect(createAssessmentSchema.parse(input).instructions).toBe(
      input.instructions,
    );
    expect(
      createAssessmentSchema.safeParse({
        ...input,
        opensAt: "2026-12-01T00:00:00.0001Z",
        closesAt: "2026-12-01T00:00:00.0002Z",
      }).success,
    ).toBe(false);
  });
});
