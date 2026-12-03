import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import express from "express";
import request from "supertest";
import { vi } from "vitest";
import { prisma } from "../../src/lib/prisma.js";
import { withPublicationRun } from "./execution.js";
import { checked, observe, inventory } from "./database.js";
import { sameInventory } from "../official-draft/plan.js";
import { publicationScenarios } from "./scenarios.js";
import { archiveScenarios } from "./archive-scenarios.js";
import { runPublicationFinalization } from "./finalization.js";
import {
  finalizePublicationAdministrator,
  finalizePublicationAcademicUsers,
} from "./credential-finalization.js";
import {
  finalizePublicationAdminWithEvidence,
  finalizePublicationAcademicWithEvidence,
} from "./credential-evidence.js";
import { safePublicationFailure } from "./failure-diagnostic.js";
import { withOfficialHttpCleanup } from "../official-support/http-cleanup.js";
import { transactionControl } from "./transaction-control.js";

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

async function listen(app: express.Express) {
  const server = createServer(app);

  server.listen(0, "127.0.0.1");

  await once(server, "listening");

  return server;
}

async function close(server: Server | undefined) {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function sameIds(actual: string[], expected: string[]) {
  return (
    JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort())
  );
}

export async function runPublicationExecution(root: string): Promise<void> {
  let cleanupAttempted = false;

  return withOfficialHttpCleanup(
    "PUBLICATION",

    async () => {
      await withPublicationRun(
        async ({ plan, fixtures, log, mode, reservedCredentials }) => {
          const verifyVersioning = mode === "C4" || mode === "C5";
          const prefix = mode.toLowerCase();

          let server: Server | undefined;
          let failed = false;
          let fixtureAttempted = false;
          let academicFixtureAttempted = false;
          let acceptingRequests = true;
          let administratorVerified = false;
          let academicVerified = mode !== "C5";
          let expectedSessionIds: readonly string[] = [];
          const sessionMarker = `official-${prefix}:${reservedCredentials.administrator.runId}`;
          let stage = "baseline";
          let password = randomBytes(48).toString("hex");
          let passwordHash = "";

          const email = `official-${prefix}-${plan.runId}@example.invalid`;
          const slug = `official-${prefix}-${plan.runId}`;
          const errors = vi
            .spyOn(console, "error")
            .mockImplementation(() => undefined);
          const noteFailure = (
            code: string,
            kind = "publication-finalization-failure",
          ): void => {
            failed = true;

            log.state.failure ??= code;

            log.state.diagnostics ??= [];

            log.state.diagnostics.push({
              kind,
              code,
            });
          };

          const saveBestEffort = (phase: string, failureCode: string): void => {
            try {
              log.save(phase);
            } catch {
              noteFailure(failureCode, "publication-journal-failure");
            }
          };

          try {
            // 1. Capture the original database inventory.

            log.save("c3-before-baseline");

            log.state.baseline = await observe(async (client) => {
              const before = await inventory(client);

              const planned = {
                ...log.state.owned,
                users: [
                  ...(log.state.owned.users ?? []),

                  ...(reservedCredentials.academic?.studentIds ?? []),
                ],

                assessment_questions: fixtures.plannedContent.map(
                  (item) => item.questionId,
                ),

                assessment_options: fixtures.plannedContent.flatMap(
                  (item) => item.optionIds,
                ),
              };

              ensure(
                sameInventory(before, await inventory(client, planned)),
                "C3_UUID_COLLISION",
              );

              const prior = await client.query(
                `
                  SELECT id FROM courses WHERE slug = $1
                  UNION ALL
                  SELECT id FROM users WHERE email = $2
                  `,
                [slug, email],
              );

              ensure(prior.rowCount === 0, "C3_RUN_ALREADY_EXISTS");

              return before;
            });

            log.save("c3-baseline-recorded");

            // 2. Prepare credentials.

            stage = "fixtures";

            passwordHash = await argon2.hash(password, {
              type: argon2.argon2id,
            });

            log.save("c3-before-fixtures");

            fixtureAttempted = true;

            // 3. Create only this run's records.

            await checked(async (tx) => {
              await tx.user.create({
                data: {
                  id: plan.userId,

                  firstName: "Synthetic " + mode,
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

                  title: "Synthetic " + mode + " " + plan.runId,

                  slug,

                  description: "Retained publication integration test",

                  createdById: plan.userId,

                  status: mode === "C5" ? "PUBLISHED" : "DRAFT",
                },

                select: { id: true },
              });

              await tx.courseLevel.create({
                data: {
                  id: plan.levelId,

                  courseId: plan.courseId,

                  title: "Synthetic " + mode + " level",

                  position: 0,

                  status: mode === "C5" ? "PUBLISHED" : "DRAFT",
                },

                select: { id: true },
              });

              await tx.courseUnit.create({
                data: {
                  id: plan.unitId,

                  levelId: plan.levelId,

                  title: "Synthetic " + mode + " unit",

                  position: 0,

                  status: mode === "C5" ? "PUBLISHED" : "DRAFT",
                },

                select: { id: true },
              });
            });

            log.save("c3-fixtures-confirmed");

            // 4. Initialize the real application.

            stage = "server";

            const { app } = await import("../../src/app.js");

            const guarded = express();

            guarded.use(
              express.json({
                limit: "16kb",
              }),
            );

            const createPath = `/api/v1/admin/courses/${plan.courseId}/assessments`;

            let loginCount = 0;
            let createCount = 0;

            guarded.use((req, res, next) => {
              // Allow only the two synthetic logins.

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

              // One C3/C4 assessment, or two independent irreversible C5 scenarios.

              if (
                req.method === "POST" &&
                req.path === createPath &&
                createCount < (mode === "C5" ? 2 : 1)
              ) {
                createCount++;
                next();
                return;
              }

              if (
                mode === "C5" &&
                req.method === "GET" &&
                req.path === createPath
              ) {
                next();
                return;
              }
              for (const ownedId of log.state.owned.assessments ?? []) {
                const base = `/api/v1/admin/assessments/${ownedId}`;

                if (
                  (req.method === "PUT" && req.path === `${base}/draft`) ||
                  (req.method === "POST" && req.path === `${base}/publish`) ||
                  (mode === "C5" &&
                    req.method === "POST" &&
                    req.path === `${base}/archive`) ||
                  (verifyVersioning &&
                    req.method === "POST" &&
                    req.path === `${base}/versions`) ||
                  (req.method === "GET" &&
                    [base, `${base}/editor`, `${base}/validation`].includes(
                      req.path,
                    ))
                ) {
                  next();
                  return;
                }
              }

              res.sendStatus(405);
            });

            guarded.use(app);

            server = await listen(guarded);

            log.save("c3-server-ready");

            // 5. Authenticate two independent sessions.

            stage = "login";

            const first = request.agent(server);
            const second = request.agent(server);

            log.save("c3-before-first-login");

            const firstLogin = await first
              .post("/api/v1/auth/login")
              .set("User-Agent", sessionMarker)
              .send({
                email,
                password,
              })
              .timeout(10000);

            ensure(
              firstLogin.status === 200 && firstLogin.body.success === true,
              "C3_FIRST_LOGIN_FAILED",
            );

            log.save("c3-before-second-login");

            const secondLogin = await second
              .post("/api/v1/auth/login")
              .set("User-Agent", sessionMarker)
              .send({
                email,
                password,
              })
              .timeout(10000);

            ensure(
              secondLogin.status === 200 && secondLogin.body.success === true,
              "C3_SECOND_LOGIN_FAILED",
            );

            const firstCookies = firstLogin.headers["set-cookie"];

            const secondCookies = secondLogin.headers["set-cookie"];

            const validCookies = (cookies: unknown) =>
              Array.isArray(cookies) &&
              cookies.some(
                (value) =>
                  typeof value === "string" &&
                  value.startsWith("kaqchikel_session=") &&
                  /HttpOnly/i.test(value) &&
                  /SameSite=Lax/i.test(value),
              );

            ensure(
              validCookies(firstCookies) && validCookies(secondCookies),
              "C3_COOKIE_CONFIGURATION",
            );

            ensure(
              JSON.stringify(firstCookies) !== JSON.stringify(secondCookies),
              "C3_SESSIONS_NOT_INDEPENDENT",
            );

            const sessions = await observe((client) =>
              client.query<{
                id: string;
                userId: string;
                userAgent: string | null;
                active: boolean;
              }>(
                `
      SELECT
        id,
        user_id AS "userId",
        user_agent AS "userAgent",
        revoked_at IS NULL AS active
      FROM sessions
      WHERE user_id = $1::uuid
      ORDER BY id
    `,
                [reservedCredentials.administrator.userId],
              ),
            );

            ensure(sessions.rows.length === 2, "C3_SESSION_COUNT");

            ensure(
              sessions.rows.every(
                (row) =>
                  row.userId === reservedCredentials.administrator.userId &&
                  row.userAgent === sessionMarker &&
                  row.active === true,
              ),
              "C3_SESSION_OWNERSHIP",
            );

            expectedSessionIds = Object.freeze(
              sessions.rows.map((row) => row.id),
            );

            ensure(new Set(expectedSessionIds).size === 2, "C3_SESSION_COUNT");

            log.state.owned.sessions = [...expectedSessionIds];

            log.state.diagnostics ??= [];

            log.state.diagnostics.push({
              kind: "publication-login-session-identities",
              sessionIds: [...expectedSessionIds],
            });

            log.save("c3-real-sessions-verified");

            password = "";
            passwordHash = "";

            // 6. Create the initial assessment via HTTP.

            stage = "assessment-creation";

            log.save("c3-before-assessment-create");

            const created = await first
              .post(createPath)
              .set("Origin", "http://localhost:3000")
              .send({
                scope: "UNIT",

                levelId: plan.levelId,

                unitId: plan.unitId,

                title: "C3 publication " + plan.runId,

                instructions: "Synthetic publication test",
              })
              .timeout(10000);

            ensure(
              created.status === 201 && created.body.success === true,
              "C3_ASSESSMENT_CREATE_FAILED",
            );

            const data = created.body.data;

            const uuid =
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

            ensure(
              typeof data?.id === "string" &&
                uuid.test(data.id) &&
                typeof data?.draftVersionId === "string" &&
                uuid.test(data.draftVersionId),
              "C3_INVALID_CREATED_IDENTIFIERS",
            );

            log.state.owned.assessments = [data.id];

            log.state.owned.assessment_versions = [data.draftVersionId];

            log.save("c3-created-identifiers-recorded");

            ensure(
              data.status === "DRAFT" &&
                data.revision === 1 &&
                data.publishedVersionId === null &&
                data.courseId === plan.courseId &&
                data.levelId === plan.levelId &&
                data.unitId === plan.unitId,
              "C3_INVALID_CREATION_RESPONSE",
            );

            // Verify ownership independently.

            await observe(async (client) => {
              const rows = await client.query<{
                valid: boolean;
              }>(
                `
                SELECT
                  a.author_id = $3::uuid
                  AND a.course_id = $4::uuid
                  AND a.level_id = $5::uuid
                  AND a.unit_id = $6::uuid
                  AND a.status = 'DRAFT'
                  AND a.scope = 'UNIT'
                  AND a.revision = 1
                  AND a.retention = 'HIGHEST'
                  AND a.published_version_id IS NULL
                  AND v.number = 1
                  AND v.sealed_at IS NULL
                  AND v.algorithm = 'official-v1'
                  AND v.pass_mark = 70
                  AND v.max_attempts = 2
                  AS valid
                FROM assessments a
                JOIN assessment_versions v
                  ON v.assessment_id = a.id
                WHERE a.id = $1::uuid
                  AND v.id = $2::uuid
                `,
                [
                  data.id,
                  data.draftVersionId,
                  plan.userId,
                  plan.courseId,
                  plan.levelId,
                  plan.unitId,
                ],
              );

              ensure(
                rows.rows.length === 1 && rows.rows[0]?.valid === true,
                "C3_INITIAL_OWNERSHIP_MISMATCH",
              );

              const audits = await client.query<{
                id: string;
              }>(
                `
                SELECT id
                FROM audit_logs
                WHERE entity_type = 'Assessment'
                  AND entity_id = $1::uuid
                  AND actor_user_id = $2::uuid
                  AND action = 'ASSESSMENT_CREATED'
                `,
                [data.id, plan.userId],
              );

              ensure(audits.rows.length === 1, "C3_CREATION_AUDIT_MISSING");

              log.state.owned.audit_logs = audits.rows.map((row) => row.id);
            });

            log.save("c3-assessment-creation-verified");

            // 7. Run publication scenarios.

            stage = "publication-scenarios";

            log.save("c3-before-publication-scenarios");

            if (mode === "C5") {
              stage = "archive-scenarios";
              await archiveScenarios(
                first,
                second,
                plan,
                log,
                fixtures,
                reservedCredentials.academic,

                () => {
                  academicFixtureAttempted = true;
                },
              );
            } else {
              await publicationScenarios(
                first,
                second,
                plan.userId,
                log,
                fixtures,
                verifyVersioning,
              );

              // 8. Verify planned content identifiers.

              stage = "planned-content";

              const plannedQuestions = fixtures.plannedContent.map(
                (item) => item.questionId,
              );

              const plannedOptions = fixtures.plannedContent.flatMap(
                (item) => item.optionIds,
              );

              ensure(
                sameIds(
                  log.state.owned.assessment_questions ?? [],
                  plannedQuestions,
                ),
                "C3_FINAL_QUESTION_IDS",
              );

              ensure(
                sameIds(
                  log.state.owned.assessment_options ?? [],
                  plannedOptions,
                ),
                "C3_FINAL_OPTION_IDS",
              );

              await observe(async (client) => {
                const ownedVersions = log.state.owned.assessment_versions ?? [];

                ensure(ownedVersions.length === 2, "C3_FINAL_VERSION_IDS");

                for (const [index, questions] of [
                  fixtures.v1,
                  fixtures.v2,
                ].entries()) {
                  const version = ownedVersions[index];

                  const persisted = await client.query<{
                    id: string;
                  }>(
                    `
                  SELECT q.id
                  FROM assessment_questions q
                  JOIN assessment_versions v
                    ON v.id = q.version_id
                  WHERE v.id = $1::uuid
                    AND v.assessment_id = $2::uuid
                    AND v.number = $3
                  `,
                    [version, data.id, index + 1],
                  );

                  ensure(
                    sameIds(
                      persisted.rows.map((row) => row.id),
                      questions.map((q) => q.id),
                    ),
                    "C3_QUESTION_VERSION_MISMATCH",
                  );

                  for (const q of questions) {
                    const options = await client.query<{ id: string }>(
                      `
                      SELECT id
                      FROM assessment_options
                      WHERE question_id = $1::uuid
                      `,
                      [q.id],
                    );

                    ensure(
                      sameIds(
                        options.rows.map((row) => row.id),
                        q.options.map((o) => o.id),
                      ),
                      "C3_OPTION_PARENT_MISMATCH",
                    );
                  }
                }

                const audits = await client.query<{
                  id: string;
                  action: string;
                  actor_user_id: string;
                }>(
                  `
                SELECT id, action, actor_user_id
                FROM audit_logs
                WHERE entity_type = 'Assessment'
                  AND entity_id = $1::uuid
                `,
                  [data.id],
                );

                const actions = audits.rows.map((row) => row.action);
                const expectedVersionAudits = verifyVersioning ? 1 : 0;

                ensure(
                  audits.rows.every(
                    (row) => row.actor_user_id === plan.userId,
                  ) &&
                    actions.filter((action) => action === "ASSESSMENT_CREATED")
                      .length === 1 &&
                    actions.filter(
                      (action) => action === "ASSESSMENT_PUBLISHED",
                    ).length === 2 &&
                    actions.filter(
                      (action) => action === "ASSESSMENT_VERSION_CREATED",
                    ).length === expectedVersionAudits &&
                    [2, 3].includes(
                      actions.filter(
                        (action) => action === "ASSESSMENT_DRAFT_UPDATED",
                      ).length,
                    ) &&
                    [
                      5 + expectedVersionAudits,
                      6 + expectedVersionAudits,
                    ].includes(actions.length) &&
                    sameIds(
                      audits.rows.map((row) => row.id),

                      log.state.owned.audit_logs ?? [],
                    ),

                  "C3_FINAL_AUDIT_OWNERSHIP",
                );
              });

              log.save("c3-planned-content-verified");
            }
          } catch (error) {
            failed = true;

            log.state.failure ??= safePublicationFailure(mode, error);

            log.state.diagnostics ??= [];

            log.state.diagnostics.push({
              kind: "publication-work-failure",
              stage,
            });

            saveBestEffort(
              "c3-failed-at-" + stage,
              "OFFICIAL_PUBLICATION_WORK_FAILURE_SAVE_FAILED",
            );
          } finally {
            acceptingRequests = false;

            // eslint-disable-next-line no-useless-assignment -- Limpieza intencional de la referencia a la credencial sintética.
            password = "";

            passwordHash = "";

            log.state.credentialsDisabled = false;

            // No permitir que un interceptor de rollback
            // pendiente afecte a la finalización.

            if (transactionControl.next !== undefined) {
              transactionControl.next = undefined;

              noteFailure(
                "OFFICIAL_PUBLICATION_PENDING_TRANSACTION_INTERCEPTOR",
              );
            }

            try {
              await withOfficialHttpCleanup(
                "PUBLICATION",

                async () => {
                  try {
                    await runPublicationFinalization({
                      mode,

                      fixtureAttempted,

                      closeServer: async () => {
                        await close(server);

                        saveBestEffort(
                          "c3-server-closed",
                          "OFFICIAL_PUBLICATION_SERVER_CLOSE_SAVE_FAILED",
                        );
                      },

                      finalizeAdministrator: async () => {
                        await finalizePublicationAdminWithEvidence(
                          log,

                          expectedSessionIds,

                          () =>
                            finalizePublicationAdministrator(
                              reservedCredentials.administrator,
                            ),
                        );

                        administratorVerified = true;
                      },

                      finalizeAcademicUsers: async () => {
                        // Reservar UUID no autoriza escrituras.

                        if (!academicFixtureAttempted) {
                          return;
                        }

                        const identity = reservedCredentials.academic;

                        if (!identity) {
                          throw new Error("OFFICIAL_C5_ACADEMIC_PLAN_INVALID");
                        }

                        await finalizePublicationAcademicWithEvidence(
                          log,

                          identity,

                          () => finalizePublicationAcademicUsers(identity),
                        );

                        academicVerified = true;
                      },
                    });
                  } catch (error) {
                    noteFailure("OFFICIAL_PUBLICATION_FINALIZATION_FAILED");

                    const allowed = new Set([
                      "OFFICIAL_PUBLICATION_SERVER_CLOSE_FAILED",
                      "OFFICIAL_PUBLICATION_ADMIN_FINALIZATION_FAILED",
                      "OFFICIAL_PUBLICATION_ACADEMIC_FINALIZATION_FAILED",
                    ]);

                    if (error instanceof AggregateError) {
                      for (const entry of error.errors as unknown[]) {
                        if (
                          entry instanceof Error &&
                          allowed.has(entry.message)
                        ) {
                          noteFailure(entry.message);
                        }
                      }
                    }
                  }

                  // Solo certificar el conjunto completo de
                  // credenciales exigido por el modo actual.

                  log.state.credentialsDisabled =
                    fixtureAttempted &&
                    administratorVerified &&
                    academicVerified;

                  if (!failed) {
                    ensure(
                      log.state.credentialsDisabled,
                      "C3_CREDENTIAL_FINALIZATION_FAILED",
                    );

                    ensure(
                      log.state.owned.sessions?.length === 2,
                      "C3_FINAL_SESSION_COUNT",
                    );

                    await observe(async (client) => {
                      log.state.final = await inventory(client);

                      log.state.historyAfter = await inventory(
                        client,
                        log.state.owned,
                      );
                    });
                  }
                },

                {
                  disconnect: async () => {
                    cleanupAttempted = true;

                    await prisma.$disconnect();
                  },

                  restoreConsole: () => {
                    errors.mockRestore();
                  },
                },
              );
            } catch {
              noteFailure(
                "OFFICIAL_PUBLICATION_FINALIZATION_OR_CLEANUP_FAILED",
              );
            }

            if (
              !log.state.credentialsDisabled ||
              log.state.failure !== undefined
            ) {
              failed = true;
            }

            saveBestEffort(
              failed
                ? "c3-finalization-failed"
                : "c3-credential-finalization-verified",

              "OFFICIAL_PUBLICATION_FINALIZATION_SAVE_FAILED",
            );
          }

          if (failed) {
            throw new Error("C3_SCENARIOS_OR_FINALIZATION_FAILED");
          }

          log.save("c3-ready-for-final-inventory-check");

          console.log({
            stage: mode,

            credentialsDisabled: log.state.credentialsDisabled,

            historicalIntegrity:
              log.state.baseline !== undefined &&
              log.state.historyAfter !== undefined &&
              sameInventory(log.state.baseline, log.state.historyAfter),

            retainedRows: Object.values(log.state.owned).reduce(
              (sum, ids) => sum + ids.length,
              0,
            ),
          });
        },
        root,
      );
    },

    {
      disconnect: async () => {
        if (!cleanupAttempted) {
          cleanupAttempted = true;

          await prisma.$disconnect();
        }
      },
    },
  );
}
