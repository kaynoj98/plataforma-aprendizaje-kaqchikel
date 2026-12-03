import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { it, vi } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { prisma } from "../../src/lib/prisma.js";
import { SESSION_COOKIE_NAME } from "../../src/modules/auth/auth.cookie.js";
import { generateSecureToken } from "../../src/utils/token.js";
import { withStudentRun, ensure, evidence } from "./execution.js";
import { makeFixtures, type Fixtures } from "./fixtures.js";
import { prepare } from "./prepare.js";
import { finalize } from "./finalization.js";
import { observe, inventory } from "./database.js";
import { sameInventory } from "../official-draft/plan.js";
import type { Journal } from "../official-draft/plan.js";
import { readProof } from "./read-proof.js";
import { withStudentHttpLifecycle } from "./http-cleanup.js";
import { withOfficialExecutionBoundary } from "../official-support/execution-boundary.js";

// Observational facade only. Real Prisma, real callbacks, real SQL and real authentication.
vi.mock("../../src/lib/prisma.js", async (original) => {
  const actual = await original<typeof import("../../src/lib/prisma.js")>();
  const { readProof, instrumentReadTransaction } =
    await import("./read-proof.js");
  const real = actual.prisma;
  return {
    ...actual,
    prisma: new Proxy(real, {
      get(target, property) {
        if (property === "$transaction")
          return (...args: unknown[]) => {
            if (readProof.active) {
              const [work, options] = args;
              if (
                typeof work !== "function" ||
                !options ||
                typeof options !== "object" ||
                !("isolationLevel" in options) ||
                options.isolationLevel !== "RepeatableRead"
              )
                throw new Error("D1_HTTP_TRANSACTION_ISOLATION");
              args[0] = async (tx: Prisma.TransactionClient) => {
                const { identitySql } = await import("./database.js");
                return work(instrumentReadTransaction(tx, identitySql));
              };
            }
            return Reflect.apply(real.$transaction, real, args);
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const academicTables = [
  "assessment_attempts",
  "assessment_responses",
  "assessment_submissions",
  "assessment_item_results",
  "assessment_grade_reviews",
  "lesson_progress",
];
async function academicSnapshot() {
  return observe(async (client) => {
    const all = await inventory(client);
    return Object.fromEntries(academicTables.map((t) => [t, all[t]!]));
  });
}
function exactKeys(value: unknown, keys: string[]) {
  ensure(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join() === [...keys].sort().join(),
    "D1_PRIVATE_PROJECTION",
  );
}
function verifyDto(value: unknown) {
  exactKeys(value, [
    "id",
    "courseId",
    "levelId",
    "unitId",
    "scope",
    "status",
    "retention",
    "publishedVersion",
    "attemptsConsumed",
    "remainingAttempts",
    "availability",
    "canStart",
    "canResume",
    "resumableAttempt",
  ]);
  const dto = value as Record<string, unknown>;
  const versionKeys = [
    "id",
    "number",
    "title",
    "instructions",
    "passMark",
    "maxAttempts",
    "opensAt",
    "closesAt",
    "solutionPolicy",
    "releaseAt",
  ];
  exactKeys(dto.publishedVersion, versionKeys);
  if (dto.resumableAttempt !== null) {
    exactKeys(dto.resumableAttempt, [
      "id",
      "number",
      "state",
      "versionId",
      "revision",
      "startedAt",
      "expiresAt",
      "version",
    ]);
    exactKeys(
      (dto.resumableAttempt as Record<string, unknown>).version,
      versionKeys,
    );
  }
  ensure(!JSON.stringify(dto).includes("D1_PRIVATE"), "D1_PRIVATE_VALUE");
}
async function scenarios(
  server: Server,
  f: Fixtures,
  tokens: Map<string, string>,
  log: Journal,
) {
  const before = await academicSnapshot();
  const assessment = (label: string) =>
    f.assessments.find((a) => a.label === label)!;
  const path = (label: string) => "/api/v1/assessments/" + assessment(label).id;
  const list = "/api/v1/courses/" + f.courses[0] + "/assessments";
  let requests = 0,
    academicReads = 0;
  const get = async (
    url: string,
    actor: string | null,
    status: number,
    reads: boolean,
  ) => {
    const proofBefore = readProof.verified;
    log.save("d1-http-before-" + (requests + 1));
    const query = request(server).get(url).timeout(10000);
    if (actor)
      query.set(
        "Cookie",
        SESSION_COOKIE_NAME +
          "=" +
          (actor === "unknown" ? generateSecureToken() : tokens.get(actor)!),
      );
    const response = await query;
    log.state.diagnostics!.push({
      kind: "d1-http-case",
      ordinal: requests + 1,
      expectedStatus: status,
      status: response.status,
      academicTransactions: readProof.verified - proofBefore,
    });
    log.save();
    ensure(
      response.status === status && response.body.success === (status === 200),
      "D1_HTTP_STATUS",
    );
    ensure(
      readProof.verified - proofBefore === (reads ? 1 : 0),
      "D1_HTTP_READ_PROOF",
    );
    if (status === 200) {
      ensure(
        response.headers["cache-control"] === "private, no-store",
        "D1_PRIVATE_CACHE",
      );
      exactKeys(response.body, ["success", "data"]);
      if ("assessments" in response.body.data) {
        exactKeys(response.body.data, [
          "assessments",
          "pagination",
          "serverNow",
        ]);
        exactKeys(response.body.data.pagination, [
          "page",
          "pageSize",
          "totalItems",
          "totalPages",
        ]);
        for (const dto of response.body.data.assessments) verifyDto(dto);
      } else {
        exactKeys(response.body.data, ["assessment", "serverNow"]);
        verifyDto(response.body.data.assessment);
      }
    }
    requests++;
    if (reads) academicReads++;
    return response.body.data;
  };
  log.save("d1-http-scenarios");
  readProof.active = true;
  try {
    for (const url of [list, path("available")]) {
      for (const actor of [
        null,
        "unknown",
        "expired",
        "revoked",
        "pending",
        "blocked",
        "disabled",
      ])
        await get(url, actor, 401, false);
      await get(url, "admin", 403, false);
      await get(url, "outsider", 404, true);
    }
    for (const actor of ["student", "teacher", "other"]) {
      await get(list, actor, 200, true);
      await get(path("available"), actor, 200, true);
      await get(path("foreign"), actor, 404, true);
    }
    await get(path("foreign"), "outsider", 200, true);
    const foreignList = await get(
      "/api/v1/courses/" + f.courses[1] + "/assessments",
      "outsider",
      200,
      true,
    );
    ensure(
      foreignList.assessments.length === 1 &&
        foreignList.assessments[0].id === assessment("foreign").id,
      "D1_COURSE_ISOLATION",
    );
    const expectations = {
      available: "AVAILABLE",
      future: "NOT_YET_OPEN",
      closed: "CLOSED",
      exhausted: "ATTEMPTS_EXHAUSTED",
      historical: "RESUMABLE",
    };
    for (const [label, expected] of Object.entries(expectations)) {
      const { assessment: dto } = await get(path(label), "student", 200, true);
      ensure(
        dto.availability === expected &&
          dto.canStart === (expected === "AVAILABLE") &&
          dto.canResume === (expected === "RESUMABLE"),
        "D1_AVAILABILITY",
      );
      if (label === "exhausted")
        ensure(
          dto.attemptsConsumed === 1 &&
            dto.remainingAttempts === 0 &&
            dto.resumableAttempt === null,
          "D1_EXHAUSTED",
        );
      if (label === "historical") {
        const own = f.attempts.find((a) => a.label === "historical")!;
        ensure(
          dto.status === "ARCHIVED" &&
            dto.publishedVersion.id === assessment(label).versions[1]!.id &&
            dto.resumableAttempt.id === own.id &&
            dto.resumableAttempt.versionId === own.versionId &&
            dto.resumableAttempt.version.id === own.versionId &&
            dto.resumableAttempt.version.number === 1 &&
            dto.attemptsConsumed === 1 &&
            dto.remainingAttempts === 1 &&
            dto.resumableAttempt.revision === 1,
          "D1_HISTORICAL_VERSION",
        );
      }
    }
    for (const label of [
      "draft",
      "archived",
      "expired",
      "hiddenLevel",
      "deletedUnit",
    ])
      await get(path(label), "student", 404, true);
    for (const actor of ["teacher", "other"]) {
      await get(path("historical"), actor, 404, true);
      const { assessment: dto } = await get(
        path("exhausted"),
        actor,
        200,
        true,
      );
      ensure(
        dto.availability === "AVAILABLE" &&
          dto.attemptsConsumed === 0 &&
          dto.remainingAttempts === 1 &&
          dto.resumableAttempt === null,
        "D1_ATTEMPT_OWNER",
      );
    }
    const expectedIds = f.assessments
      .filter((a) => Object.hasOwn(expectations, a.label))
      .map((a) => a.id)
      .sort()
      .reverse();
    const collected: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const data = await get(
        list + "?page=" + page + "&pageSize=2",
        "student",
        200,
        true,
      );
      ensure(
        data.pagination.totalItems === 5 &&
          data.pagination.totalPages === 3 &&
          data.pagination.page === page &&
          data.pagination.pageSize === 2,
        "D1_PAGINATION",
      );
      collected.push(...data.assessments.map((a: { id: string }) => a.id));
    }
    ensure(collected.join() === expectedIds.join(), "D1_STABLE_ORDER");
    const repeated = await get(
      list + "?page=1&pageSize=2",
      "student",
      200,
      true,
    );
    ensure(
      repeated.assessments.map((a: { id: string }) => a.id).join() ===
        expectedIds.slice(0, 2).join(),
      "D1_PAGE_REPEAT",
    );
    const empty = await get(list + "?page=4&pageSize=2", "student", 200, true);
    ensure(
      empty.assessments.length === 0 && empty.pagination.totalItems === 5,
      "D1_PAGE_EMPTY",
    );
    for (const url of [
      "/api/v1/courses/invalid/assessments",
      "/api/v1/assessments/invalid",
      list + "?extra=1",
      path("available") + "?extra=1",
      list + "?page=0",
      list + "?pageSize=101",
    ])
      await get(url, "student", 400, false);
  } finally {
    readProof.active = false;
  }
  ensure(
    sameInventory(before, await academicSnapshot()),
    "D1_ACADEMIC_CHANGED",
  );
  // validateSession legitimately revokes the three inactive users' own sessions, and nothing academic.
  await observe(async (client) => {
    const rows = await client.query<{ id: string; revoked: boolean }>(
      "SELECT id,revoked_at IS NOT NULL AS revoked FROM sessions WHERE id=ANY($1::uuid[])",
      [f.sessions.map((s) => s.id)],
    );
    ensure(
      rows.rows.length === 10 &&
        rows.rows.every((row) => {
          const s = f.sessions.find((s) => s.id === row.id)!;
          return (
            row.revoked ===
            ["revoked", "pending", "blocked", "disabled"].includes(s.label)
          );
        }),
      "D1_AUTH_SESSION_EFFECTS",
    );
  });
  evidence(log, "d1-http", { requests });
  evidence(log, "d1-read-only", {
    academicReads,
    sameTransaction: true,
    isolation: "repeatable read",
  });
  evidence(log, "d1-academic-unchanged", {
    tables: academicTables.length,
    authRevocations: 3,
  });
}
async function runStudentHttpExecution(): Promise<void> {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);

  await withStudentHttpLifecycle(
    async (beforeClosure) => {
      await withStudentRun(
        makeFixtures,

        async ({ fixtures: f, log }) => {
          const tokens = await prepare(f, log);

          let server: Server | undefined;

          let httpFailed = false;
          let closeFailed = false;

          let acceptingRequests = true;

          try {
            const { app } = await import("../../src/app.js");

            const guarded = express();

            const paths = new Set([
              ...f.courses.map(
                (id) => "/api/v1/courses/" + id + "/assessments",
              ),

              ...f.assessments.map((a) => "/api/v1/assessments/" + a.id),

              "/api/v1/courses/invalid/assessments",

              "/api/v1/assessments/invalid",
            ]);

            guarded.use((req, res, next) => {
              if (!acceptingRequests) {
                res.sendStatus(503);
                return;
              }

              if (req.method === "GET" && paths.has(req.path)) {
                next();
              } else {
                res.sendStatus(405);
              }
            });

            guarded.use(app);

            server = createServer(guarded);

            server.listen(0, "127.0.0.1");

            await once(server, "listening");

            await scenarios(server, f, tokens, log);
          } catch {
            httpFailed = true;

            log.state.diagnostics!.push({
              kind: "d1-http-failure",

              phase: log.state.phase,
            });

            log.save();
          } finally {
            acceptingRequests = false;

            tokens.clear();

            try {
              if (server?.listening) {
                await new Promise<void>((resolve, reject) =>
                  server!.close((error) => (error ? reject(error) : resolve())),
                );
              }
            } catch {
              closeFailed = true;

              log.state.diagnostics!.push({
                kind: "d1-server-close-failure",
              });

              log.save();
            }
          }

          ensure(!httpFailed && !closeFailed, "D1_HTTP_OR_SERVER_CLOSE_FAILED");
        },

        ({ fixtures, log }) => finalize(fixtures, log),

        undefined,

        beforeClosure,
      );
    },

    {
      resetReadProof: () => {
        readProof.active = false;
      },

      restoreConsole: () => {
        errors.mockRestore();
      },

      disconnect: () => prisma.$disconnect(),
    },
  );
}

it("D1 real student queries, authentication and retained fixtures", () =>
  withOfficialExecutionBoundary(
    "D1",

    runStudentHttpExecution,
  ));
