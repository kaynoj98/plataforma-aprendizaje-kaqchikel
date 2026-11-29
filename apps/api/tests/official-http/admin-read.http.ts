import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { AuthContext } from "../../src/modules/auth/auth.types.js";
import { AppError } from "../../src/errors/app-error.js";
import { isDeepStrictEqual } from "node:util";
import {
  validateStoredPublication,
  type PublicationCandidate,
} from "../../src/modules/assessments/assessment.publish-validation.js";

// Only session validation is simulated. No auth repository, login, session creation/revocation.
vi.mock("../../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: async (token: string): Promise<AuthContext> => {
      if (!["a2-admin", "a2-user", "a2-teacher"].includes(token)) {
        throw new AppError(
          401,
          "INVALID_SESSION",
          "Sesión sintética inválida.",
        );
      }
      return {
        sessionId: "a2-memory-only",
        expiresAt: new Date("2099-01-01T00:00:00Z"),
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          firstName: "Synthetic",
          lastName: "A2",
          email: "a2@example.invalid",
          role: token === "a2-admin" ? "ADMIN" : "USER",
          profileType: token === "a2-teacher" ? "TEACHER" : "STUDENT",
          status: "ACTIVE",
          emailVerifiedAt: null,
          lastLoginAt: null,
          createdAt: new Date(0),
          updatedAt: new Date(0),
        },
      };
    },
  },
}));

import { prisma } from "../../src/lib/prisma.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { createAdminAssessmentRouter } from "../../src/modules/assessments/assessment.routes.js";
import { officialAssessmentsEnabled } from "../../src/modules/assessments/assessment.config.js";
import {
  assertIdentity,
  type Identity,
} from "../official-support/isolation.js";

// Locator from the verified synthetic fixture inventory. Never select by arbitrary user data.
const courseId = "3626434a-1d72-42ee-850e-40c781d56fd9";
const missingId = "00000000-0000-4000-8000-000000000000";
const listPath = (id = courseId) => `/api/v1/admin/courses/${id}/assessments`;
const detailPath = (id: string) => `/api/v1/admin/assessments/${id}`;
const editorPath = (id: string) => `${detailPath(id)}/editor`;
const previewPath = (id: string) => `${detailPath(id)}/preview`;
const validationPath = (id: string) =>
  `/api/v1/admin/assessments/${id}/validation`;

let server: Server | undefined;
let disabledServer: Server | undefined;
let assessmentId: string;
let otherCourseId: string;
let baseline: string | undefined;
let originalFlag: string | undefined;

async function readOnly<T>(
  read: (tx: Prisma.TransactionClient) => Promise<T>,
  isolationLevel: "ReadCommitted" | "RepeatableRead" = "ReadCommitted",
): Promise<T> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const rows = await tx.$queryRaw<
          (Identity & { read_only: string; default_read_only: string })[]
        >`
        SELECT current_database() AS database, current_user AS username, session_user,
          host(inet_server_addr()) AS address, inet_server_port() AS port,
          current_setting('server_version_num') AS version, pg_is_in_recovery() AS recovery,
          current_setting('transaction_read_only') AS read_only,
          current_setting('default_transaction_read_only') AS default_read_only,
          EXISTS (SELECT 1 FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
            AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)) AS unsafe_role
      `;
        assertIdentity(rows[0]);
        expect(
          rows[0]?.read_only === "on" && rows[0]?.default_read_only === "on",
        ).toBe(true);
        return read(tx);
      },
      { isolationLevel, timeout: 10000 },
    );
  } catch {
    throw new Error("A2_READ_PREFLIGHT_OR_FIXTURE_CHECK_FAILED");
  }
}

async function snapshot() {
  return readOnly(async (tx) => {
    const rows = await tx.assessment.findMany({
      where: { courseId },
      orderBy: { id: "asc" },
      take: 101,
      select: {
        id: true,
        status: true,
        revision: true,
        publishedVersionId: true,
        _count: { select: { versions: true, attempts: true } },
      },
    });
    expect(rows.length > 0 && rows.length <= 100).toBe(true);
    return JSON.stringify(rows); // Kept in memory only; never print IDs or content.
  });
}

async function listen(app: express.Express) {
  const instance = createServer(app);
  instance.listen(0, "127.0.0.1"); // Never bind publicly.
  await once(instance, "listening");
  return instance;
}
function get(path: string, token: string | null = "a2-admin") {
  if (!server) throw new Error("A2_SERVER_NOT_READY");
  const call = request(server).get(path);
  return token ? call.set("Cookie", "kaqchikel_session=" + token) : call;
}
function noPrivateKeys(value: unknown): void {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    expect(
      [
        "rubric",
        "mediaSnapshot",
        "requestHash",
        "passwordHash",
        "token",
        "correctOptionId",
        "alternativeOrders",
        "sentenceText",
        "audioTranscript",
        "responses",
        "options",
        "pairs",
      ].includes(key),
    ).toBe(false);
    noPrivateKeys(child);
  }
}

beforeAll(async () => {
  // A1 setup has already verified identity/checksum and selected DATABASE_URL.
  originalFlag = process.env.OFFICIAL_ASSESSMENTS_ENABLED;
  process.env.OFFICIAL_ASSESSMENTS_ENABLED = "true";
  expect(officialAssessmentsEnabled()).toBe(true);

  await readOnly(async (tx) => {
    const course = await tx.course.findFirst({
      where: { id: courseId, title: "Ensayo", slug: courseId, deletedAt: null },
      select: { id: true },
    });

    expect(Boolean(course)).toBe(true);
    const rows = await tx.assessment.findMany({
      where: { courseId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 2,
      select: { id: true, courseId: true },
    });

    if (rows.length < 2)
      throw new Error("Two existing synthetic assessments required");
    expect(rows.every((row) => row.courseId === courseId)).toBe(true);
    assessmentId = rows[0]!.id;

    // Another existing course: only its identifier is read, never student information.
    const other = await tx.course.findFirst({
      where: { id: { not: courseId }, deletedAt: null },
      orderBy: { id: "asc" },
      select: { id: true },
    });

    if (!other)
      throw new Error("Another existing course required for isolation");
    otherCourseId = other.id;
    expect(await tx.assessment.count({ where: { id: missingId } })).toBe(0);
    expect(await tx.course.count({ where: { id: missingId } })).toBe(0);
  });

  baseline = await snapshot();
  const { app } = await import("../../src/app.js");
  const guarded = express();
  guarded.use((req, res, next) => {
    // App contains other routes; none are reachable through this test server.
    if (
      req.method !== "GET" ||
      !/^\/api\/v1\/admin\/(courses\/[^/]+\/assessments|assessments\/[^/]+(?:\/(?:editor|preview|validation))?)$/.test(
        req.path,
      )
    ) {
      res.sendStatus(405);
      return;
    }
    next();
  });
  guarded.use(app);
  server = await listen(guarded);
  const disabled = express();
  disabled.use(
    "/api/v1/admin",
    createAdminAssessmentRouter({
      ...process.env,
      OFFICIAL_ASSESSMENTS_ENABLED: undefined,
    }),
  );
  disabled.use((_req, res) => {
    res.sendStatus(404);
  });
  disabledServer = await listen(disabled);
});

afterAll(async () => {
  // Close listeners even if a fixture or request assertion failed.
  for (const instance of [server, disabledServer]) {
    if (instance?.listening)
      await new Promise<void>((resolve, reject) =>
        instance.close((error) => (error ? reject(error) : resolve())),
      );
  }
  try {
    if (baseline !== undefined)
      expect((await snapshot()) === baseline).toBe(true);
  } finally {
    await prisma.$disconnect();
    if (originalFlag === undefined)
      delete process.env.OFFICIAL_ASSESSMENTS_ENABLED;
    else process.env.OFFICIAL_ASSESSMENTS_ENABLED = originalFlag;
  }
});

it("ADMIN lists real synthetic assessments with the standard envelope", async () => {
  const response = await get(listPath()).expect(200);
  expect(response.body.success).toBe(true);
  expect(response.body.data.length > 0).toBe(true);
  expect(
    response.body.data.every(
      (row: { courseId: string }) => row.courseId === courseId,
    ),
  ).toBe(true);
  expect(response.headers["cache-control"]).toBe("private, no-store");
  noPrivateKeys(response.body);
});

it("ADMIN reads real detail, current draft and sealed version history", async () => {
  const response = await get(detailPath(assessmentId)).expect(200);
  const value = response.body.data.assessment;
  expect(
    response.body.success &&
      value.id === assessmentId &&
      value.courseId === courseId,
  ).toBe(true);

  const expected = await readOnly(async (tx) => ({
    draft: await tx.assessmentVersion.findFirst({
      where: { assessmentId, sealedAt: null },
      select: { id: true },
    }),
    count: await tx.assessmentVersion.count({
      where: { assessmentId, sealedAt: { not: null } },
    }),
    parent: await tx.assessment.findUnique({
      where: { id: assessmentId },
      select: { publishedVersionId: true },
    }),
  }));
  expect(
    (value.draftVersion?.id ?? null) === (expected.draft?.id ?? null),
  ).toBe(true);
  expect(
    (value.publishedVersion?.id ?? null) ===
      expected.parent?.publishedVersionId,
  ).toBe(true);
  expect(value.versionsPagination.totalItems).toBe(expected.count);
  expect(
    value.publishedVersions.every(
      (version: { sealedAt: string | null }) => version.sealedAt !== null,
    ),
  ).toBe(true);
  noPrivateKeys(response.body);
});

it("paginates in the same stable order as PostgreSQL", async () => {
  const expected = await readOnly((tx) =>
    tx.assessment.findMany({
      where: { courseId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 2,
      select: { id: true },
    }),
  );
  const first = await get(listPath() + "?page=1&pageSize=1").expect(200);
  const second = await get(listPath() + "?page=2&pageSize=1").expect(200);
  const repeated = await get(listPath() + "?page=1&pageSize=1").expect(200);
  expect(
    first.body.data.length === 1 && first.body.data[0].id === expected[0]?.id,
  ).toBe(true);
  expect(
    second.body.data.length === 1 && second.body.data[0].id === expected[1]?.id,
  ).toBe(true);
  expect(JSON.stringify(first.body) === JSON.stringify(repeated.body)).toBe(
    true,
  );
});

it.each(["DRAFT", "PUBLISHED", "ARCHIVED"] as const)(
  "filters %s and preserves filter on page two",
  async (status) => {
    const expected = await readOnly(async (tx) => ({
      count: await tx.assessment.count({ where: { courseId, status } }),
      rows: await tx.assessment.findMany({
        where: { courseId, status },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: 1,
        take: 1,
        select: { id: true },
      }),
    }));
    const response = await get(
      listPath() + "?page=2&pageSize=1&status=" + status,
    ).expect(200);
    expect(response.body.pagination.totalItems).toBe(expected.count);
    expect(
      JSON.stringify(
        response.body.data.map((row: { id: string }) => row.id),
      ) === JSON.stringify(expected.rows.map((row) => row.id)),
    ).toBe(true);
    expect(
      response.body.data.every(
        (row: { status: string }) => row.status === status,
      ),
    ).toBe(true);
  },
);

it("isolates results from another existing course", async () => {
  const response = await get(listPath(otherCourseId) + "?pageSize=5").expect(
    200,
  );
  const expected = await readOnly((tx) =>
    tx.assessment.findMany({
      where: { courseId: otherCourseId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: { id: true },
    }),
  );
  expect(
    response.body.data.every(
      (row: { courseId: string }) => row.courseId === otherCourseId,
    ),
  ).toBe(true);
  expect(
    JSON.stringify(response.body.data.map((row: { id: string }) => row.id)) ===
      JSON.stringify(expected.map((row) => row.id)),
  ).toBe(true);
});
it("rejects invalid UUIDs", async () => {
  await get(listPath("invalid")).expect(400);
  await get(detailPath("invalid")).expect(400);
});
it("returns 404 for confirmed missing resources", async () => {
  await get(listPath(missingId)).expect(404);
  await get(detailPath(missingId)).expect(404);
});
it.each(["a2-user", "a2-teacher"])(
  "rejects %s through the real role middleware",
  async (token) => {
    await get(listPath(), token).expect(403);
    await get(detailPath(assessmentId), token).expect(403);
  },
);
it("rejects missing cookie without calling real session storage", async () => {
  await get(listPath(), null).expect(401);
});
it("does not register official routes when activation is absent", async () => {
  if (!disabledServer) throw new Error("A2_SERVER_NOT_READY");
  await request(disabledServer).get(listPath()).expect(404);
  await request(disabledServer).get(detailPath(assessmentId)).expect(404);
});

it.runIf(Boolean(process.env.OFFICIAL_C1_EDITOR_ASSESSMENT_ID))(
  "C1 editor and preview read the retained B3 draft without changes",
  async () => {
    const editorId = process.env.OFFICIAL_C1_EDITOR_ASSESSMENT_ID;

    if (!editorId) {
      throw new Error("C1_EDITOR_ASSESSMENT_ID_REQUIRED");
    }

    async function editorSnapshot() {
      return readOnly(async (tx) => {
        const parent = await tx.assessment.findUnique({
          where: { id: editorId },

          select: {
            id: true,
            courseId: true,
            levelId: true,
            unitId: true,
            scope: true,
            status: true,
            revision: true,
            publishedVersionId: true,
          },
        });

        const draft = await tx.assessmentVersion.findFirst({
          where: {
            assessmentId: editorId,
            sealedAt: null,
          },

          select: {
            id: true,
            number: true,
            title: true,
            instructions: true,
            passMark: true,
            maxAttempts: true,

            questions: {
              orderBy: [{ position: "asc" }, { id: "asc" }],

              select: {
                id: true,
                type: true,
                position: true,
                prompt: true,
                feedback: true,
                weight: true,
                rubric: true,

                options: {
                  orderBy: [{ position: "asc" }, { id: "asc" }],

                  select: {
                    id: true,
                    position: true,
                    label: true,
                  },
                },
              },
            },
          },
        });

        if (!parent || !draft) {
          throw new Error("C1_EDITOR_FIXTURE_NOT_FOUND");
        }

        return {
          parent,

          draft: {
            ...draft,
            passMark: draft.passMark.toString(),

            questions: draft.questions.map((question) => ({
              ...question,
              weight: question.weight.toString(),
            })),
          },
        };
      });
    }

    // Read the expected database state before the HTTP request.
    const before = await editorSnapshot();

    expect(before.draft.questions.length).toBeGreaterThan(0);

    // ADMIN request.
    const response = await get(editorPath(editorId)).expect(200);

    const value = response.body.data.assessment;

    expect(response.body.success).toBe(true);

    expect(value.id === before.parent.id).toBe(true);
    expect(value.status).toBe(before.parent.status);
    expect(value.revision).toBe(before.parent.revision);

    expect(value.publishedVersionId === before.parent.publishedVersionId).toBe(
      true,
    );

    expect(value.canEditDraft).toBe(before.parent.status !== "ARCHIVED");

    expect(value.draftVersion.id === before.draft.id).toBe(true);

    expect(value.draftVersion.number).toBe(before.draft.number);

    expect(value.draftVersion.passMark).toBe(before.draft.passMark);

    expect(
      isDeepStrictEqual(value.draftVersion.questions, before.draft.questions),
    ).toBe(true);

    expect(response.headers["cache-control"]).toBe("private, no-store");

    // Unauthorized and invalid requests.
    await get(editorPath(editorId), null).expect(401);
    await get(editorPath(editorId), "a2-user").expect(403);
    await get(editorPath(editorId), "a2-teacher").expect(403);

    await get(editorPath("invalid")).expect(400);
    await get(editorPath(missingId)).expect(404);

    await get(editorPath(editorId) + "?page=1").expect(400);

    // Ensure the feature flag still protects the route.
    if (!disabledServer) {
      throw new Error("C1_DISABLED_SERVER_NOT_READY");
    }

    await request(disabledServer).get(editorPath(editorId)).expect(404);

    // C1.2: verify the student-oriented preview.
    expect(before.parent.status).not.toBe("ARCHIVED");

    const previewResponse = await get(previewPath(editorId)).expect(200);

    const expectedPreview = {
      assessmentId: before.parent.id,
      courseId: before.parent.courseId,
      levelId: before.parent.levelId,
      unitId: before.parent.unitId,
      scope: before.parent.scope,
      status: before.parent.status,
      revision: before.parent.revision,

      preview: {
        versionId: before.draft.id,
        versionNumber: before.draft.number,
        title: before.draft.title,
        instructions: before.draft.instructions,
        passMark: before.draft.passMark,
        maxAttempts: before.draft.maxAttempts,
        questionCount: before.draft.questions.length,

        questions: before.draft.questions.map((question) => ({
          id: question.id,
          type: question.type,
          position: question.position,
          prompt: question.prompt,

          options: question.options.map((option) => ({
            id: option.id,
            position: option.position,
            label: option.label,
          })),
        })),
      },
    };

    expect(
      isDeepStrictEqual(previewResponse.body, {
        success: true,
        data: expectedPreview,
      }),
    ).toBe(true);

    expect(previewResponse.headers["cache-control"]).toBe("private, no-store");

    // Preview authorization.
    await get(previewPath(editorId), null).expect(401);

    await get(previewPath(editorId), "a2-user").expect(403);

    await get(previewPath(editorId), "a2-teacher").expect(403);

    // Invalid and missing resources.
    await get(previewPath("invalid")).expect(400);
    await get(previewPath(missingId)).expect(404);

    await get(previewPath(editorId) + "?version=2").expect(400);

    // Feature flag protection.
    await request(disabledServer).get(previewPath(editorId)).expect(404);

    // Verify that the selected academic data did not change.
    const after = await editorSnapshot();

    expect(isDeepStrictEqual(before, after)).toBe(true);
  },
);

async function publicationSnapshot(id: string, runId: string) {
  return readOnly(async (tx) => {
    const parent = await tx.assessment.findUniqueOrThrow({
      where: { id },

      select: {
        id: true,
        courseId: true,
        levelId: true,
        unitId: true,
        scope: true,
        status: true,
        retention: true,
        revision: true,
        publishedVersionId: true,
      },
    });

    const course = await tx.course.findUnique({
      where: {
        id: parent.courseId,
      },

      select: {
        slug: true,
      },
    });

    // Confirm that this is a retained B3 synthetic fixture.

    expect(course?.slug === `official-b3-${runId}`).toBe(true);

    const level = parent.levelId
      ? await tx.courseLevel.findUnique({
          where: {
            id: parent.levelId,
          },

          select: {
            courseId: true,
          },
        })
      : null;

    const unit = parent.unitId
      ? await tx.courseUnit.findUnique({
          where: {
            id: parent.unitId,
          },

          select: {
            levelId: true,
          },
        })
      : null;

    const versions = await tx.assessmentVersion.findMany({
      where: {
        assessmentId: id,
      },

      orderBy: [{ number: "asc" }, { id: "asc" }],

      include: {
        questions: {
          orderBy: [{ position: "asc" }, { id: "asc" }],

          include: {
            options: {
              orderBy: [{ position: "asc" }, { id: "asc" }],
            },

            _count: {
              select: {
                pairs: true,
              },
            },
          },
        },
      },
    });

    const attemptCounts = [];

    for (const version of versions) {
      const count = await tx.assessmentAttempt.count({
        where: {
          versionId: version.id,
        },
      });

      attemptCounts.push({
        versionId: version.id,
        count,
      });
    }

    const auditCount = await tx.auditLog.count({
      where: {
        entityType: "Assessment",
        entityId: id,
      },
    });

    return {
      parent,
      level,
      unit,
      versions,
      attemptCounts,
      auditCount,
    };
  }, "RepeatableRead");
}

it.runIf(process.env.OFFICIAL_C2_VALIDATION_ENABLED === "true")(
  "C2 validation reads retained B3 drafts without changes",
  async () => {
    const fixtures = [
      {
        assessmentId: "86447289-028d-4d22-8072-211089e186ab",

        runId: "22ac5648-a880-44a4-9ddd-52c3f1363833",

        emptyDraft: false,
      },

      {
        assessmentId: "41aa5eec-8493-44bf-8877-9483006ef689",

        runId: "3b61a3ce-30b7-4354-9af5-7b4a5b4f1ba4",

        emptyDraft: true,
      },
    ];

    for (const fixture of fixtures) {
      const before = await publicationSnapshot(
        fixture.assessmentId,
        fixture.runId,
      );

      try {
        const parent = before.parent;

        const drafts = before.versions.filter(
          (version) => version.sealedAt === null,
        );

        expect(drafts.length === 1).toBe(true);

        if (fixture.emptyDraft) {
          expect(parent.status === "PUBLISHED").toBe(true);

          expect(drafts[0]!.questions.length === 0).toBe(true);
        } else {
          expect(drafts[0]!.questions.length > 0).toBe(true);
        }

        const candidate: PublicationCandidate = {
          id: parent.id,
          courseId: parent.courseId,
          levelId: parent.levelId,
          unitId: parent.unitId,

          scope: parent.scope,
          status: parent.status,
          retention: parent.retention,
          revision: parent.revision,

          drafts: drafts.map((version) => ({
            id: version.id,
            sealedAt: version.sealedAt,
            algorithm: version.algorithm,

            title: version.title,
            instructions: version.instructions,

            passMark: version.passMark.toString(),
            maxAttempts: version.maxAttempts,

            opensAt: version.opensAt,
            closesAt: version.closesAt,
            releaseAt: version.releaseAt,
            solutionPolicy: version.solutionPolicy,

            attemptCount: before.attemptCounts.find(
              (item) => item.versionId === version.id,
            )!.count,

            questions: version.questions.map((question) => ({
              id: question.id,
              type: question.type,
              position: question.position,
              prompt: question.prompt,
              feedback: question.feedback,

              weight: question.weight.toString(),
              rubric: question.rubric,

              mediaId: question.mediaId,
              mediaSnapshot: question.mediaSnapshot,
              pairCount: question._count.pairs,

              options: question.options.map((option) => ({
                id: option.id,
                position: option.position,
                label: option.label,
              })),
            })),
          })),
        };

        const published = before.versions.find(
          (version) => version.id === parent.publishedVersionId,
        );

        const hierarchyMatches =
          before.level !== null &&
          before.unit !== null &&
          before.level.courseId === parent.courseId &&
          before.unit.levelId === parent.levelId;

        const publishedVersionMatches =
          parent.status === "DRAFT"
            ? parent.publishedVersionId === null
            : parent.status === "PUBLISHED"
              ? published !== undefined && published.sealedAt !== null
              : true;

        const expected = validateStoredPublication(candidate, {
          hierarchyMatches,
          publishedVersionMatches,
        });

        // Independent negative fixture expectation.

        if (fixture.emptyDraft) {
          expect(expected.valid).toBe(false);

          expect(expected.issues).toContainEqual(
            expect.objectContaining({
              code: "QUESTION_COUNT_INVALID",
              path: "questions",
            }),
          );
        }

        const response = await get(validationPath(fixture.assessmentId)).expect(
          200,
        );

        const expectedResponse = {
          success: true,

          data: {
            assessmentId: parent.id,
            revision: parent.revision,

            draftVersionId: drafts[0]!.id,

            valid: expected.valid,
            issues: expected.issues,
          },
        };

        expect(isDeepStrictEqual(response.body, expectedResponse)).toBe(true);

        expect(response.headers["cache-control"]).toBe("private, no-store");

        noPrivateKeys(response.body);

        // Only disclose non-sensitive test results.

        console.info(
          fixture.emptyDraft ? "C2 empty B3 draft:" : "C2 retained B3 draft:",
          expected.valid ? "VALID" : "INVALID",
          "issues:",
          expected.issues.length,
        );
      } finally {
        const after = await publicationSnapshot(
          fixture.assessmentId,
          fixture.runId,
        );

        expect(isDeepStrictEqual(before, after)).toBe(true);
      }
    }

    // Real HTTP middleware and route restrictions.

    const path = validationPath(fixtures[0]!.assessmentId);

    await get(path, null).expect(401);

    await get(path, "a2-user").expect(403);

    await get(path, "a2-teacher").expect(403);

    await get(validationPath("invalid")).expect(400);

    await get(validationPath(missingId)).expect(404);

    await get(path + "?includeRubric=true").expect(400);

    if (!disabledServer) {
      throw new Error("A2_SERVER_NOT_READY");
    }

    await request(disabledServer).get(path).expect(404);
  },
);
