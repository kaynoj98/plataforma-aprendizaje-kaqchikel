import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, beforeEach, afterEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  transaction: vi.fn(),
  query: vi.fn(),
  versionRead: vi.fn(),
  versionUpdate: vi.fn(),
  questions: vi.fn(),
  options: vi.fn(),
  deleteOptions: vi.fn(),
  deleteQuestions: vi.fn(),
  createQuestion: vi.fn(),
  createOption: vi.fn(),
  update: vi.fn(),
  audit: vi.fn(),
  attempts: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: { $transaction: m.transaction },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: { validateSession: m.session },
}));

vi.mock("../src/config/env.js", () => ({
  env: { NODE_ENV: "test", WEB_ORIGIN: "http://localhost:3000" },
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
import { editDraftSchema } from "../src/modules/assessments/assessment.draft-schema.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { notFoundHandler } from "../src/middlewares/not-found.js";

const id = "11111111-1111-4111-8111-111111111111";
const vid = "22222222-2222-4222-8222-222222222222";
const qid = "33333333-3333-4333-8333-333333333333";
const oid = "44444444-4444-4444-8444-444444444444";
const other = "55555555-5555-4555-8555-555555555555";
const url = "/api/v1/admin/assessments/" + id + "/draft";
const trial =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";
const enabled = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_ASSESSMENTS_ENABLED: "true",
  DATABASE_URL: trial,
  OFFICIAL_TEST_DATABASE_URL: trial,
};
const question = {
  id: qid,
  type: "MULTIPLE_CHOICE",
  position: 0,
  prompt: "Ä tz’ ch’ k’ q’ b’ t’",
  feedback: "ë ï ö ü",
  weight: "1.0001",
  options: [{ id: oid, position: 0, label: "Rutzil" }],
  rubric: { correctOptionKey: oid },
};
const body = {
  expectedRevision: 1,
  title: "Borrador",
  instructions: "",
  passMark: "70",
  maxAttempts: 2,
  solutionPolicy: "NEVER",
  opensAt: null,
  closesAt: null,
  releaseAt: null,
  questions: [question],
};
function app(config: NodeJS.ProcessEnv = enabled) {
  const result = express();
  result.use(express.json());
  result.use(cookieParser());
  result.use("/api/v1/admin", createAdminAssessmentRouter(config));
  result.use(notFoundHandler);
  result.use(errorHandler);
  return result;
}
const put = (data: object = body, path = url) =>
  request(app())
    .put(path)
    .set("Cookie", "kaqchikel_session=synthetic")
    .set("Origin", "http://localhost:3000")
    .send(data);
let revision = 1;
let pendingRevision = 1;
let committed: string[] = [];
let pending: string[] = [];
let tail = Promise.resolve();
const tx = {
  $queryRaw: m.query,
  assessmentVersion: {
    findUniqueOrThrow: m.versionRead,
    update: m.versionUpdate,
  },
  assessmentQuestion: {
    findMany: m.questions,
    deleteMany: m.deleteQuestions,
    create: m.createQuestion,
  },
  assessmentOption: {
    findMany: m.options,
    deleteMany: m.deleteOptions,
    createMany: m.createOption,
  },
  assessmentAttempt: { count: m.attempts },
  assessment: { update: m.update },
  auditLog: { create: m.audit },
};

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
  revision = 1;
  committed = [];
  pending = [];
  tail = Promise.resolve();
  m.session.mockResolvedValue({
    user: { id: other, role: "ADMIN", profileType: "OTHER" },
  });
  m.query.mockImplementation(async (strings: TemplateStringsArray) => {
    const sql = strings.join("");
    if (sql.includes("FROM users")) return [{ id: other }];
    if (sql.includes("FROM assessment_versions"))
      return [{ id: vid, sealed_at: null }];
    return [{ id, revision, status: "DRAFT" }];
  });
  m.versionRead.mockResolvedValue({
    id: vid,
    number: 1,
    sealedAt: null,
    title: "Before",
    instructions: "",
    passMark: "70",
    maxAttempts: 2,
    opensAt: null,
    closesAt: null,
    solutionPolicy: "NEVER",
    releaseAt: null,
    questions: [],
  });
  m.questions.mockResolvedValue([]);
  m.options.mockResolvedValue([]);
  m.attempts.mockResolvedValue(0);
  for (const [name, fn] of Object.entries({
    deleteOptions: m.deleteOptions,
    deleteQuestions: m.deleteQuestions,
    createQuestion: m.createQuestion,
    createOption: m.createOption,
    audit: m.audit,
  })) {
    fn.mockImplementation(async () => {
      pending.push(name);
      return { id: other, count: 1 };
    });
  }
  m.versionUpdate.mockImplementation(async ({ data }: { data: object }) => {
    pending.push("version");
    return { id: vid, number: 1, sealedAt: null, ...data };
  });
  m.update.mockImplementation(
    async ({ data }: { data: { revision: number } }) => {
      pendingRevision = data.revision;
      pending.push("revision");
      return { id };
    },
  );
  // Serialized transaction double models row-lock scheduling, not actual PostgreSQL locks.
  m.transaction.mockImplementation(
    async (action: (client: typeof tx) => Promise<unknown>) => {
      const previous = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      pending = [];
      pendingRevision = revision;
      try {
        const value = await action(tx);
        committed.push(...pending);
        revision = pendingRevision;
        return value;
      } finally {
        pending = [];
        release();
      }
    },
  );
});

it("ADMIN replaces a draft, returns revision 2 and appends a transactional audit", async () => {
  const response = await put().expect(200);
  expect(response.body).toMatchObject({
    success: true,
    data: {
      id,
      revision: 2,
      draftVersionId: vid,
      draftVersion: { questions: [question], sealedAt: null },
    },
  });
  expect(response.headers["cache-control"]).toBe("private, no-store");
  expect(m.transaction).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: "ReadCommitted",
  });
  expect(m.audit.mock.calls[0]?.[0].data).toMatchObject({
    action: "ASSESSMENT_DRAFT_UPDATED",
    actorUserId: other,
    entityId: id,
    oldValues: { revision: 1 },
    newValues: { revision: 2 },
  });
  expect(committed.at(-1)).toBe("audit");
});
it("uses actor -> assessment -> draft locks and scopes every delete to the draft", async () => {
  await put().expect(200);
  expect(m.query.mock.calls.map((call) => call[0].join(""))).toEqual([
    expect.stringContaining("FOR SHARE"),
    expect.stringContaining("FROM assessments"),
    expect.stringContaining("AND sealed_at IS NULL ORDER BY id FOR UPDATE"),
  ]);
  expect(m.query.mock.calls[1]?.[0].join("")).toContain("FOR UPDATE");
  expect(m.deleteOptions).toHaveBeenCalledWith({
    where: { question: { versionId: vid } },
  });
  expect(m.deleteQuestions).toHaveBeenCalledWith({ where: { versionId: vid } });
  expect(m.versionUpdate.mock.calls[0]?.[0].where).toEqual({ id: vid });
  expect(m.update.mock.calls[0]?.[0].data).toEqual({ revision: 2 });
});
it("rejects stale expectedRevision before content writes", async () => {
  await put({ ...body, expectedRevision: 2 }).expect(409);
  expect(committed).toEqual([]);
  expect(m.deleteQuestions).not.toHaveBeenCalled();
});
it("serializes two edits of the same revision: one success, one conflict", async () => {
  const replies = await Promise.all([
    put(),
    put({ ...body, title: "Concurrent" }),
  ]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(revision).toBe(2);
  expect(m.audit).toHaveBeenCalledTimes(1);
});
it.each(["STUDENT", "TEACHER"])(
  "rejects Role.USER with profile %s",
  async (profileType) => {
    m.session.mockResolvedValue({
      user: { id: other, role: "USER", profileType },
    });
    await put().expect(403);
    expect(m.transaction).not.toHaveBeenCalled();
  },
);
it("rejects an absent session", async () => {
  await request(app())
    .put(url)
    .set("Origin", "http://localhost:3000")
    .send(body)
    .expect(401);
  expect(m.transaction).not.toHaveBeenCalled();
});
it.each([undefined, "null", "https://evil.invalid", "http://localhost:3000/"])(
  "rejects Origin %s",
  async (origin) => {
    const req = request(app())
      .put(url)
      .set("Cookie", "kaqchikel_session=synthetic");
    if (origin !== undefined) req.set("Origin", origin);
    await req.send(body).expect(403);
    expect(m.session).not.toHaveBeenCalled();
  },
);
it("rejects cross-site metadata", async () => {
  await put().set("Sec-Fetch-Site", "cross-site").expect(403);
  expect(m.session).not.toHaveBeenCalled();
});
it("rejects invalid assessment UUID", async () => {
  await put(body, "/api/v1/admin/assessments/no/draft").expect(400);
});
it.each([
  [0, 403],
  [1, 404],
  [2, 409],
])(
  "rejects missing actor/assessment/draft at lock %s",
  async (index, status) => {
    const defaults = [[{ id: other }], [{ id, revision: 1, status: "DRAFT" }]];
    for (let i = 0; i < index; i++) m.query.mockResolvedValueOnce(defaults[i]);
    m.query.mockResolvedValueOnce([]);
    await put().expect(status);
    expect(committed).toEqual([]);
  },
);
it("rejects a sealed version defensively", async () => {
  m.versionRead.mockResolvedValueOnce({ sealedAt: new Date(), questions: [] });
  await put().expect(409);
  expect(m.deleteQuestions).not.toHaveBeenCalled();
});
it("rejects archived assessments", async () => {
  m.query
    .mockResolvedValueOnce([{ id: other }])
    .mockResolvedValueOnce([{ id, revision: 1, status: "ARCHIVED" }]);
  await put().expect(409);
});
it.each(["IMAGE_RECOGNITION", "MATCHING"])(
  "does not replace existing unsupported %s content",
  async (type) => {
    m.versionRead.mockResolvedValueOnce({
      sealedAt: null,
      questions: [
        { type, mediaId: null, mediaSnapshot: null, _count: { pairs: 0 } },
      ],
    });
    await put().expect(409);
    expect(m.deleteOptions).not.toHaveBeenCalled();
  },
);
it("does not touch a version referenced by an attempt", async () => {
  m.attempts.mockResolvedValueOnce(1);
  await put().expect(409);
  expect(committed).toEqual([]);
});
it("rejects a question belonging to another version", async () => {
  m.questions.mockResolvedValueOnce([{ id: qid, versionId: other }]);
  await put().expect(400);
  expect(m.deleteQuestions).not.toHaveBeenCalled();
});
it.each([other, qid])(
  "rejects option reassignment/foreign version (%s)",
  async (parent) => {
    m.options.mockResolvedValueOnce([
      {
        id: oid,
        questionId: parent,
        question: { versionId: parent === qid ? other : vid },
      },
    ]);
    await put().expect(400);
    expect(committed).toEqual([]);
  },
);
it("allows existing IDs belonging to this draft and question", async () => {
  m.questions.mockResolvedValueOnce([{ id: qid, versionId: vid }]);
  m.options.mockResolvedValueOnce([
    { id: oid, questionId: qid, question: { versionId: vid } },
  ]);
  await put().expect(200);
});
it("keeps a published assessment and its sealed pointer unchanged while editing its separate draft", async () => {
  m.query
    .mockResolvedValueOnce([{ id: other }])
    .mockResolvedValueOnce([{ id, revision: 1, status: "PUBLISHED" }]);
  await put().expect(200);
  expect(m.versionUpdate.mock.calls[0]?.[0].where).toEqual({ id: vid });
  expect(m.update.mock.calls[0]?.[0]).toEqual({
    where: { id },
    data: { revision: 2 },
    select: { id: true },
  });
  expect(m.createQuestion.mock.calls[0]?.[0].data.versionId).toBe(vid);
});
it("supports position swaps by replacing only draft options before reinserting", async () => {
  await put({
    ...body,
    questions: [
      {
        ...question,
        options: [
          { id: oid, position: 1, label: "A" },
          { id: other, position: 0, label: "B" },
        ],
      },
    ],
  }).expect(200);
  expect(
    m.createOption.mock.calls[0]?.[0].data.map((o: { id: string }) => o.id),
  ).toEqual([other, oid]);
  expect(
    m.deleteOptions.mock.invocationCallOrder[0]! <
      m.deleteQuestions.mock.invocationCallOrder[0]!,
  ).toBe(true);
  expect(
    m.deleteQuestions.mock.invocationCallOrder[0]! <
      m.createQuestion.mock.invocationCallOrder[0]!,
  ).toBe(true);
});
it.each([
  { questions: [] },
  { questions: [{ ...question, prompt: "", options: [], rubric: {} }] },
])("allows an incomplete but structurally safe draft", async (change) => {
  await put({ ...body, ...change }).expect(200);
});
it.each([
  { expectedRevision: 0 },
  { expectedRevision: 1.5 },
  { expectedRevision: 2147483647 },
  { expectedRevision: undefined },
  { questions: undefined },
  { maxAttempts: 3 },
  { passMark: "60" },
  { title: "" },
  { title: "x".repeat(201) },
  { instructions: "x".repeat(5001) },
  { retention: "LATEST" },
  { status: "PUBLISHED" },
  { sealedAt: null },
  { versionId: other },
  { opensAt: "2030-01-02T00:00:00Z", closesAt: "2030-01-01T00:00:00Z" },
  { solutionPolicy: "AFTER_RELEASE" },
  { releaseAt: "2030-01-01T00:00:00Z" },
  { questions: Array.from({ length: 51 }, () => question) },
])("rejects invalid configuration without a transaction", async (change) => {
  await put({ ...body, ...change }).expect(400);
  expect(m.transaction).not.toHaveBeenCalled();
});
it.each([
  { id: "bad" },
  { type: "IMAGE_RECOGNITION" },
  { mediaId: other },
  { mediaSnapshot: {} },
  { weight: "0" },
  { weight: "0.0000" },
  { weight: "-1" },
  { weight: "1e2" },
  { weight: "100000" },
  { weight: "1.00001" },
  { weight: 1 },
  { position: -1 },
  { rubric: { correctOptionKey: other } },
  { rubric: { correct: true } },
  { rubric: [] },
  {
    options: [
      { id: oid, position: 0, label: "a" },
      { id: oid, position: 1, label: "b" },
    ],
  },
  {
    options: [
      { id: oid, position: 0, label: "a" },
      { id: other, position: 0, label: "b" },
    ],
  },
  { options: Array.from({ length: 11 }, () => question.options[0]) },
  { prompt: "\u0000" },
])("rejects invalid question structure", async (change) => {
  await put({ ...body, questions: [{ ...question, ...change }] }).expect(400);
  expect(m.transaction).not.toHaveBeenCalled();
});
it.each([
  { ...question },
  { ...question, id: other },
  { ...question, id: oid, position: 1 },
])(
  "rejects duplicate question IDs/positions or cross-kind UUIDs",
  async (second) => {
    await put({ ...body, questions: [question, second] }).expect(400);
  },
);
it.each([
  "versionUpdate",
  "createQuestion",
  "createOption",
  "audit",
  "update",
] as const)(
  "rolls back all staged effects when %s fails (transaction double)",
  async (stage) => {
    m[stage].mockRejectedValueOnce(new Error("private-database-diagnostic"));
    const response = await put().expect(500);
    expect(committed).toEqual([]);
    expect(revision).toBe(1);
    expect(JSON.stringify(response.body)).not.toContain(
      "private-database-diagnostic",
    );
  },
);
it("does not return success if commit itself fails", async () => {
  m.transaction.mockImplementationOnce(async (action) => {
    await action(tx);
    throw new Error("commit");
  });
  await put().expect(500);
  expect(revision).toBe(1);
});
it.each(["P2002", "P2034"])(
  "maps concurrent identifier/transaction conflict %s",
  async (code) => {
    m.createOption.mockRejectedValueOnce({ code });
    await put().expect(409);
    expect(revision).toBe(1);
  },
);
it.each([
  {},
  { ...enabled, OFFICIAL_ASSESSMENTS_ENABLED: undefined },
  {
    ...enabled,
    DATABASE_URL: trial.replace(
      "kaqchikel_ensayo_20261119_72a1b2c3",
      "kaqchikel",
    ),
  },
])("leaves PUT absent outside the isolated opt-in", async (config) => {
  await request(app(config)).put(url).send(body).expect(404);
  expect(m.transaction).not.toHaveBeenCalled();
});
it("does not add an official student route exposing rubric", async () => {
  await request(app())
    .put("/api/v1/assessments/" + id + "/draft")
    .send(body)
    .expect(404);
  expect(m.transaction).not.toHaveBeenCalled();
});
it("retains Unicode and decimal strings without normalization or floating-point rounding", () => {
  const result = editDraftSchema.parse(body);
  expect(result.questions[0]?.prompt).toBe(question.prompt);
  expect(result.questions[0]?.feedback).toBe(question.feedback);
  expect(result.questions[0]?.weight).toBe("1.0001");
});
