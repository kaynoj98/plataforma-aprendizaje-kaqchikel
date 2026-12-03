import { makeFixtures, validateFixtures } from "./fixtures.js";
import { safeFailure, recordHttp, sqlDiagnostic } from "./diagnostics.js";
import { scenarios } from "./scenarios.js";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import express from "express";
import request from "supertest";
import { vi } from "vitest";
import { prisma } from "../../src/lib/prisma.js";
import { assessmentRepository } from "../../src/modules/assessments/assessment.repository.js";
import { createAssessmentSchema } from "../../src/modules/assessments/assessment.schemas.js";
import { createAdminAssessmentRouter } from "../../src/modules/assessments/assessment.routes.js";
import { authorizeRun } from "./authorization.js";
import { checked, observe, inventory } from "./database.js";
import {
  makePlan,
  journal,
  assertDelta,
  sameInventory,
  isExpectedRollback,
  type Journal,
} from "./plan.js";
import { withExclusiveMaintenance } from "./maintenance.js";
import { runDraftFinalization } from "./finalization.js";
import { finalizeDraftCredentials } from "./credential-finalization.js";
import { finalizeDraftWithEvidence } from "./credential-evidence.js";
import { withOfficialHttpCleanup } from "../official-support/http-cleanup.js";

const ensure = (condition: boolean, code: string) => {
  if (!condition) throw new Error(code);
};
async function listen(app: express.Express) {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}
async function close(server: Server | undefined) {
  if (server?.listening)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
}

// One sequential scenario, no retries: durable journal precedes every potentially ambiguous commit.
export async function runDraftExecution(root: string): Promise<void> {
  return withExclusiveMaintenance(root, async () => {
    const plan = Object.freeze(makePlan(authorizeRun(process.env).runId));
    const reservedIdentity = Object.freeze({
      runId: plan.runId,
      userId: plan.userId,
    });

    const sessionMarker = "official-b3:" + reservedIdentity.runId;
    let expectedSessionIds: readonly string[] = [];
    let acceptingRequests = true;
    const fixtures = makeFixtures();
    validateFixtures(fixtures); // Before any fixture writes.

    let log: Journal | undefined;
    let server: Server | undefined;
    let disabled: Server | undefined;
    let password = randomBytes(48).toString("hex");

    const email = "official-b3-" + plan.runId + "@example.invalid";

    let passwordHash = "";
    let failed = false;
    let fixtureAttempted = false;
    let stage = "reserve";
    let diagnosticError = false;

    const noteFailure = (
      code: string,
      kind = "b3-finalization-failure",
    ): void => {
      failed = true;

      if (!log) return;

      log.state.failure ??= code;

      log.state.diagnostics ??= [];

      log.state.diagnostics.push({
        kind,
        code,
      });
    };

    const errors = vi.spyOn(console, "error").mockImplementation(() => {
      diagnosticError = true;
    });
    try {
      log = journal(plan, root);
      stage = "baseline";
      log.state.baseline = await observe(async (client) => {
        const before = await inventory(client);
        ensure(
          sameInventory(before, await inventory(client, log!.state.owned)),
          "UUID_COLLISION",
        );
        const prior = await client.query(
          "SELECT id FROM courses WHERE slug=$1",
          ["official-b3-" + plan.runId],
        );
        ensure(prior.rowCount === 0, "RUN_ALREADY_IN_DATABASE");
        return before;
      });
      passwordHash = await argon2.hash(password, { type: argon2.argon2id });
      log.save("before-fixtures");
      stage = "fixtures";
      fixtureAttempted = true;
      await checked(async (tx) => {
        await tx.user.create({
          data: {
            id: plan.userId,
            firstName: "Synthetic B3",
            lastName: plan.runId,
            email,
            passwordHash,
            role: "ADMIN",
            profileType: "OTHER",
            status: "ACTIVE",
            emailVerifiedAt: new Date(),
          },
          select: { id: true },
        });
        await tx.course.create({
          data: {
            id: plan.courseId,
            title: "Synthetic B3 " + plan.runId,
            slug: "official-b3-" + plan.runId,
            description: "Retained official HTTP test",
            createdById: plan.userId,
            status: "DRAFT",
          },
          select: { id: true },
        });
        await tx.courseLevel.create({
          data: {
            id: plan.levelId,
            courseId: plan.courseId,
            title: "Synthetic B3 level",
            position: 0,
            status: "DRAFT",
          },
          select: { id: true },
        });
        await tx.courseUnit.create({
          data: {
            id: plan.unitId,
            levelId: plan.levelId,
            title: "Synthetic B3 unit",
            position: 0,
            status: "DRAFT",
          },
          select: { id: true },
        });
      });
      log.save("fixtures-confirmed");
      const path = "/api/v1/admin/courses/" + plan.courseId + "/assessments";
      const payload = {
        scope: "UNIT",
        levelId: plan.levelId,
        unitId: plan.unitId,
        title:
          "B3 " + plan.runId + " — ä, ë, ï, ö, ü, tz’, ch’, k’, q’, b’, t’",
      };
      const { app } = await import("../../src/app.js");
      const guarded = express();
      guarded.use(express.json({ limit: "16kb" }));
      let loginCount = 0;
      guarded.use((req, res, next) => {
        if (!acceptingRequests) {
          res.sendStatus(503);
          return;
        }
        if (
          req.method === "POST" &&
          req.path === "/api/v1/auth/login" &&
          req.body?.email === email &&
          req.get("user-agent") === sessionMarker &&
          loginCount < 2
        ) {
          loginCount++;
          next();
          return;
        }
        if (
          req.method === "PUT" &&
          req.path ===
            "/api/v1/admin/assessments/" +
              log?.state.owned.assessments?.[0] +
              "/draft"
        ) {
          next();
          return;
        }
        if (req.method === "POST" && req.path === path) {
          next();
          return;
        }
        res.sendStatus(405);
      });
      guarded.use(app);
      server = await listen(guarded);

      const agent = request.agent(server);
      stage = "login";
      log.save("before-login");

      const login = await agent
        .post("/api/v1/auth/login")
        .set("User-Agent", sessionMarker)
        .send({ email, password })
        .timeout(10000);
      recordHttp(log, login, 200);
      ensure(
        login.status === 200 && login.body.success === true,
        "LOGIN_FAILED",
      );
      // Cookies remain only in Supertest memory. Never include a response in assertions/logs.
      const cookies = login.headers["set-cookie"];
      ensure(
        Array.isArray(cookies) &&
          cookies.some(
            (value: string) =>
              value.startsWith("kaqchikel_session=") &&
              /HttpOnly/i.test(value) &&
              /SameSite=Lax/i.test(value),
          ),
        "COOKIE",
      );
      const secondAgent = request.agent(server);
      log.save("before-second-login");

      const secondLogin = await secondAgent
        .post("/api/v1/auth/login")
        .set("User-Agent", sessionMarker)
        .send({ email, password })
        .timeout(10000);

      recordHttp(log, secondLogin, 200);
      ensure(secondLogin.status === 200, "SECOND_LOGIN");
      ensure(
        JSON.stringify(secondLogin.headers["set-cookie"]) !==
          JSON.stringify(cookies),
        "INDEPENDENT_SESSIONS",
      );
      const sessions = await observe((client) =>
        client.query<{
          id: string;
          userId: string;
          userAgent: string | null;
        }>(
          `
      SELECT
        id,
        user_id AS "userId",
        user_agent AS "userAgent"
      FROM sessions
      WHERE user_id = $1::uuid
      ORDER BY id
    `,
          [reservedIdentity.userId],
        ),
      );

      ensure(sessions.rows.length === 2, "SESSION_COUNT");

      ensure(
        sessions.rows.every(
          (row) =>
            row.userId === reservedIdentity.userId &&
            row.userAgent === sessionMarker,
        ),
        "SESSION_OWNERSHIP",
      );

      expectedSessionIds = Object.freeze(sessions.rows.map((row) => row.id));
      ensure(new Set(expectedSessionIds).size === 2, "SESSION_COUNT");
      log.state.owned.sessions = [...expectedSessionIds];
      log.state.diagnostics ??= [];
      log.state.diagnostics.push({
        kind: "b3-login-session-identities",
        sessionIds: [...expectedSessionIds],
      });

      log.save("login-confirmed");
      password = "";
      passwordHash = "";
      stage = "negatives";
      const beforeNegative = await observe((client) => inventory(client));
      const missing = await request(server)
        .post(path)
        .set("Origin", "http://localhost:3000")
        .send(payload);
      ensure(missing.status === 401, "MISSING_SESSION");
      const untrusted = await agent
        .post(path)
        .set("Origin", "https://untrusted.invalid")
        .send(payload);
      ensure(untrusted.status === 403, "CSRF");
      const invalid = await agent
        .post(path)
        .set("Origin", "http://localhost:3000")
        .send({ ...payload, mediaId: plan.userId });
      ensure(invalid.status === 400, "INVALID_BODY");
      const off = express();
      off.use(
        "/api/v1/admin",
        createAdminAssessmentRouter({
          ...process.env,
          OFFICIAL_ASSESSMENTS_ENABLED: undefined,
        }),
      );
      off.use((_req, res) => {
        res.sendStatus(404);
      });
      disabled = await listen(off);
      ensure(
        (await request(disabled).post(path).send(payload)).status === 404,
        "DISABLED_MODULE",
      );
      ensure(
        sameInventory(
          beforeNegative,
          await observe((client) => inventory(client)),
        ),
        "NEGATIVE_WRITES",
      );
      log.save("negatives-verified");
      stage = "repository-rollback";
      // Bypass HTTP/Zod deliberately: the second INSERT violates assessment_versions_check.
      // Production repository's real READ COMMITTED transaction first inserts the Assessment.
      const input = createAssessmentSchema.parse(payload);
      const beforeRollback = await observe((client) => inventory(client));
      let rejected = false;
      try {
        await assessmentRepository.create(plan.courseId, plan.userId, {
          ...input,
          opensAt: new Date("2030-01-02T00:00:00Z"),
          closesAt: new Date("2030-01-01T00:00:00Z"),
        });
      } catch (error) {
        // Prisma adapter-pg may nest PostgreSQL diagnostics; never print the raw error.
        rejected = isExpectedRollback(error);
        log.state.diagnostics ??= [];
        log.state.diagnostics.push(sqlDiagnostic(error));
        log.save();
      }
      ensure(rejected, "EXPECTED_SQLSTATE_AND_CONSTRAINT_NOT_OBSERVED");
      ensure(
        sameInventory(
          beforeRollback,
          await observe((client) => inventory(client)),
        ),
        "PARTIAL_ROLLBACK",
      );
      log.state.rollback = true;
      log.save("rollback-verified");
      stage = "http-commit";
      log.save("before-http-commit"); // Never retry if interrupted here.
      const created = await agent
        .post(path)
        .set("Origin", "http://localhost:3000")
        .send(payload)
        .timeout(10000);
      recordHttp(log, created, 201);
      ensure(
        created.status === 201 && created.body.success === true,
        "CREATE_STATUS",
      );
      const data = created.body.data;
      ensure(
        typeof data?.id === "string" &&
          typeof data?.draftVersionId === "string",
        "CREATE_IDS",
      );
      log.state.owned.assessments = [data.id];
      log.state.owned.assessment_versions = [data.draftVersionId];
      log.save("http-response-recorded");
      ensure(
        data.status === "DRAFT" &&
          data.revision === 1 &&
          data.retention === "HIGHEST" &&
          data.courseId === plan.courseId &&
          data.levelId === plan.levelId &&
          data.unitId === plan.unitId &&
          data.publishedVersionId === null &&
          data.draftVersion?.number === 1 &&
          data.draftVersion?.sealedAt === null &&
          Number(data.draftVersion?.passMark) === 70 &&
          data.draftVersion?.maxAttempts === 2,
        "HTTP_CONTRACT",
      );
      stage = "second-connection-persistence";
      await observe(async (client) => {
        const rows = await client.query<{ valid: boolean }>(
          `
        SELECT a.status='DRAFT' AND a.revision=1 AND a.retention='HIGHEST' AND a.scope='UNIT'
          AND a.course_id=$3::uuid AND a.level_id=$4::uuid AND a.unit_id=$5::uuid AND a.author_id=$6::uuid
          AND a.published_version_id IS NULL AND v.number=1 AND v.sealed_at IS NULL
          AND v.pass_mark=70 AND v.max_attempts=2 AND v.title=$7 AND v.algorithm='official-v1'
          AND v.solution_policy='NEVER' AND v.opens_at IS NULL AND v.closes_at IS NULL AND v.release_at IS NULL AS valid
        FROM assessments a JOIN assessment_versions v ON v.assessment_id=a.id
        WHERE a.id=$1::uuid AND v.id=$2::uuid`,
          [
            data.id,
            data.draftVersionId,
            plan.courseId,
            plan.levelId,
            plan.unitId,
            plan.userId,
            payload.title,
          ],
        );
        ensure(
          rows.rows.length === 1 && rows.rows[0]?.valid === true,
          "PERSISTENCE",
        );
        const audit = await client.query<{ id: string; valid: boolean }>(
          `
        SELECT id, action='ASSESSMENT_CREATED' AND entity_type='Assessment'
          AND new_values->>'draftVersionId'=$3 AND new_values->>'courseId'=$4 AS valid
        FROM audit_logs WHERE entity_id=$1::uuid AND actor_user_id=$2::uuid`,
          [data.id, plan.userId, data.draftVersionId, plan.courseId],
        );
        ensure(
          audit.rows.length === 1 && audit.rows[0]?.valid === true,
          "AUDIT",
        );
        log!.state.owned.audit_logs = audit.rows.map((row) => row.id);
        // Whole-inventory comparison below detects any extra question, attempt, submission, or relation.
        const after = await inventory(client);
        assertDelta(log!.state.baseline!, after, log!.state.owned);
        ensure(
          sameInventory(
            log!.state.baseline!,
            await inventory(client, log!.state.owned),
          ),
          "HISTORY_CHANGED",
        );
      });
      log.state.persistence = true;
      log.save("persisted-and-audit-recorded");
      stage = "draft-scenarios";

      await scenarios(agent, secondAgent, plan.userId, log, fixtures);
      ensure(!diagnosticError, "UNEXPECTED_SERVER_ERROR");
    } catch (error) {
      failed = true;

      if (log) {
        try {
          log.state.failure ??= safeFailure(error);
        } catch {
          log.state.failure ??= "UNCLASSIFIED_FAILURE";
        }

        try {
          log.save("failed-at-" + stage + "-manual-reconciliation-required");
        } catch {
          noteFailure(
            "OFFICIAL_B3_WORK_FAILURE_SAVE_FAILED",
            "b3-journal-failure",
          );
        }
      }
    } finally {
      acceptingRequests = false;

      // eslint-disable-next-line no-useless-assignment -- Limpieza intencional de la referencia a la credencial sintética.
      password = "";

      passwordHash = "";

      try {
        await withOfficialHttpCleanup(
          "B3",

          async () => {
            try {
              await runDraftFinalization({
                fixtureAttempted,

                closePrimary: () => close(server),

                closeSecondary: () => close(disabled),

                finalizeCredentials: async () => {
                  if (!log) {
                    throw new Error("OFFICIAL_B3_MISSING_JOURNAL");
                  }

                  const activeLog = log;

                  // Comprobar que la evidencia
                  // no sustituyó las sesiones
                  // observadas inicialmente.

                  const recordedSessions = [
                    ...(activeLog.state.owned.sessions ?? []),
                  ];

                  if (
                    JSON.stringify([...expectedSessionIds].sort()) !==
                    JSON.stringify([...recordedSessions].sort())
                  ) {
                    noteFailure("OFFICIAL_B3_SESSION_EVIDENCE_CHANGED");
                  }

                  await finalizeDraftWithEvidence(
                    activeLog,

                    () => finalizeDraftCredentials(reservedIdentity),
                  );
                },
              });
            } catch (error) {
              noteFailure("OFFICIAL_B3_FINALIZATION_FAILED");

              // Conservar únicamente los códigos
              // conocidos del coordinador.

              const allowed = new Set([
                "OFFICIAL_B3_PRIMARY_SERVER_CLOSE_FAILED",
                "OFFICIAL_B3_SECONDARY_SERVER_CLOSE_FAILED",
                "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",
              ]);

              if (error instanceof AggregateError) {
                for (const entry of error.errors as unknown[]) {
                  if (entry instanceof Error && allowed.has(entry.message)) {
                    noteFailure(entry.message);
                  }
                }
              }
            }

            // Conservar las comprobaciones finales
            // de inventario del consumidor original.

            if (log && fixtureAttempted && !failed) {
              const activeLog = log;

              ensure(
                activeLog.state.credentialsDisabled,
                "CREDENTIAL_FINALIZATION",
              );

              await observe(async (client) => {
                activeLog.state.final = await inventory(client);

                activeLog.state.historyAfter = await inventory(
                  client,
                  activeLog.state.owned,
                );

                assertDelta(
                  activeLog.state.baseline!,
                  activeLog.state.final,
                  activeLog.state.owned,
                );

                ensure(
                  sameInventory(
                    activeLog.state.baseline!,
                    activeLog.state.historyAfter,
                  ),
                  "FINAL_HISTORY_CHANGED",
                );
              });
            }
          },

          {
            disconnect: () => prisma.$disconnect(),

            restoreConsole: () => {
              errors.mockRestore();
            },
          },
        );
      } catch {
        noteFailure("OFFICIAL_B3_FINALIZATION_OR_CLEANUP_FAILED");
      }

      // Un error registrado por el servidor
      // también impide certificar la ejecución.

      if (diagnosticError) {
        noteFailure("OFFICIAL_B3_UNEXPECTED_SERVER_ERROR");
      }

      if (log) {
        if (
          !fixtureAttempted ||
          !log.state.credentialsDisabled ||
          log.state.failure !== undefined
        ) {
          failed = true;
        }

        // La fase terminal se guarda únicamente
        // después de finalizar toda la limpieza.

        try {
          log.save(
            failed ? "manual-reconciliation-required" : "retained-and-verified",
          );
        } catch {
          noteFailure("OFFICIAL_B3_TERMINAL_SAVE_FAILED", "b3-journal-failure");

          // No reintentar el cierre.
          // Conservar el estado disponible
          // para reconciliación manual.
        }
      }
    }

    if (failed) {
      throw new Error("OFFICIAL_B3_FAILED_REVIEW_MANIFEST_NO_RETRY");
    }
  });
}
