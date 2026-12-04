import { resolve } from "node:path";
import type { Client } from "pg";
import {
  makePlan,
  journal,
  assertDelta,
  sameInventory,
} from "../official-draft/plan.js";
import { withExclusiveMaintenance } from "../official-draft/maintenance.js";
import { withPreservedCleanup } from "../official-support/cleanup.js";
import { authorizeRun } from "./authorization.js";
import { makeFixtures } from "./fixtures.js";
import type { Fixtures } from "./fixtures.js";
import { prepare } from "./prepare.js";
import { finalize } from "./finalization.js";
import { observe, inventory } from "./database.js";
import { existsSync } from "node:fs";
import type { Journal } from "../official-draft/plan.js";

export interface ScenarioEvidence {
  rollback: boolean;
  raceVerified: boolean;
}

type ScenarioWork = (
  fixtures: Fixtures,
  tokens: ReadonlyMap<string, string>,
  log: Journal,
) => Promise<ScenarioEvidence>;

type AttemptRow = {
  id: string;
  courseId: string;
  enrollmentId: string;
  assessmentId: string;
  versionId: string;
  requestId: string;
  number: number;
  revision: number;
  state: string;
};

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

// ======================================================
// 1. IDENTIFICAR INTENTOS PROPIOS
// ======================================================

async function discoverAttempts(client: Client, f: Fixtures) {
  const requestIds = f.assessments.flatMap((a) => a.requestIds);

  const result = await client.query<AttemptRow>(
    `
      SELECT
        id::text AS id,
        course_id::text AS "courseId",
        enrollment_id::text AS "enrollmentId",
        assessment_id::text AS "assessmentId",
        version_id::text AS "versionId",
        request_id::text AS "requestId",
        number,
        revision,
        state::text AS state
      FROM public.assessment_attempts
      WHERE enrollment_id = ANY($1::uuid[])
         OR assessment_id = ANY($2::uuid[])
         OR request_id = ANY($3::uuid[])
         OR course_id = $4::uuid
      ORDER BY id
    `,

    [
      f.enrollments.map((e) => e.id),
      f.assessments.map((a) => a.id),
      requestIds,
      f.courseId,
    ],
  );

  const enrollment = f.enrollments.find((e) => e.userId === f.student.id);

  ensure(enrollment, "D2_RESERVED_ENROLLMENT_MISSING");

  const ids = new Set<string>();

  return result.rows.map((row) => {
    const assessment = f.assessments.find((a) => a.id === row.assessmentId);

    ensure(
      assessment &&
        row.courseId === f.courseId &&
        row.enrollmentId === enrollment.id &&
        row.versionId === assessment.versionId &&
        assessment.requestIds.some((requestId) => requestId === row.requestId),

      "D2_ATTEMPT_OWNERSHIP",
    );

    ensure(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        row.id,
      ) && !ids.has(row.id),

      "D2_ATTEMPT_IDENTITY_INVALID",
    );

    ids.add(row.id);

    return {
      ...row,
      label: assessment.label,
    };
  });
}

// ======================================================
// 2. COMPROBAR RESULTADOS FINALES
// ======================================================

function verifyAttempts(
  f: Fixtures,
  rows: Awaited<ReturnType<typeof discoverAttempts>>,
): void {
  ensure(rows.length === 4, "D2_UNEXPECTED_ATTEMPT_COUNT");

  for (const assessment of f.assessments) {
    const matching = rows.filter((row) => row.label === assessment.label);

    if (assessment.label === "rollback") {
      ensure(matching.length === 0, "D2_ROLLBACK_RETAINED_ATTEMPT");

      continue;
    }

    ensure(matching.length === 1, "D2_ATTEMPT_COUNT_PER_CASE");

    const row = matching[0]!;

    ensure(row.number === 1, "D2_ATTEMPT_NUMBER_INVALID");

    if (assessment.label !== "differentRequestRace") {
      ensure(
        row.requestId === assessment.requestIds[0],

        "D2_ATTEMPT_REQUEST_MISMATCH",
      );
    }

    if (assessment.label === "expiration") {
      ensure(
        row.state === "EXPIRED" && row.revision === 2,

        "D2_EXPIRATION_NOT_PERSISTED",
      );
    } else {
      ensure(
        row.state === "OPEN" && row.revision === 1,

        "D2_OPEN_ATTEMPT_INVALID",
      );
    }
  }
}

// ======================================================
// 3. COORDINADOR PRINCIPAL
// ======================================================

export async function withAttemptRun(
  work: ScenarioWork,

  disconnect: () => Promise<void>,

  root = resolve(".cache", "official-draft"),
): Promise<void> {
  let cleanupAttempted = false;

  const disconnectOnce = async () => {
    if (cleanupAttempted) {
      return;
    }

    cleanupAttempted = true;

    await disconnect();
  };

  return withPreservedCleanup(
    async () => {
      const { runId } = authorizeRun(process.env);

      await withExclusiveMaintenance(
        root,

        async () => {
          ensure(!existsSync(resolve(root, runId)), "D2_RUN_ID_ALREADY_USED");

          const plan = makePlan(runId);
          const fixtures = makeFixtures(plan);

          // Copia independiente de las identidades.
          const reserved = structuredClone(fixtures);
          const log = journal(plan, root);

          let stage = "reserve";
          let fixtureAttempted = false;
          let tokens: Map<string, string> | undefined;
          let proof: ScenarioEvidence | undefined;
          log.state.diagnostics = [];

          const noteFailure = (code: string): void => {
            log.state.failure ??= code;

            log.state.diagnostics!.push({
              kind: "d2-failure",
              code,
            });
          };

          try {
            log.state.owned = structuredClone(reserved.owned);

            // Registrar las claves ANTES de
            // cualquier escritura o peticion HTTP.

            log.state.diagnostics.push({
              kind: "d2-reserved-identities",

              mode: "D2",

              courseId: reserved.courseId,

              enrollments: reserved.enrollments,

              assessments: reserved.assessments.map((a) => ({
                id: a.id,
                versionId: a.versionId,
                label: a.label,
                requestIds: [...a.requestIds],
              })),
            });

            log.save("d2-reserved");

            // =================================
            // INVENTARIO PREVIO
            // =================================

            stage = "baseline";

            const baseline = await observe(async (client) => {
              const before = await inventory(client);

              const withoutPlanned = await inventory(client, reserved.owned);

              ensure(
                sameInventory(before, withoutPlanned),

                "D2_UUID_COLLISION",
              );

              const existing = await discoverAttempts(client, reserved);

              ensure(
                existing.length === 0,

                "D2_REQUEST_COLLISION",
              );

              return before;
            });

            log.state.baseline = baseline;

            log.save("d2-baseline-recorded");

            // =================================
            // PREPARACION Y ESCENARIOS
            // =================================

            stage = "work";

            try {
              tokens = await prepare(
                fixtures,
                log,

                () => {
                  fixtureAttempted = true;
                },
              );

              log.save("d2-before-http");

              proof = await work(fixtures, tokens, log);

              ensure(
                proof.rollback === true && proof.raceVerified === true,

                "D2_INCOMPLETE_SCENARIO_EVIDENCE",
              );

              log.state.rollback = true;
              log.state.raceVerified = true;
              log.save("d2-scenarios-verified");
            } catch {
              noteFailure("D2_FAILED_WORK");
            } finally {
              tokens?.clear();

              // ===============================
              // FINALIZACION DE CREDENCIALES
              // ===============================

              if (fixtureAttempted) {
                try {
                  log.save("d2-before-finalization");
                } catch {
                  noteFailure("D2_FINALIZATION_JOURNAL_FAILED");
                }

                try {
                  const result = await finalize(reserved);

                  log.state.credentialsDisabled = result.complete;

                  log.state.diagnostics!.push({
                    kind: "d2-credential-result",

                    users: result.users,
                    sessions: result.sessions,

                    complete: result.complete,
                  });

                  if (!result.complete) {
                    noteFailure("D2_INCOMPLETE_CREDENTIALS");
                  }
                } catch {
                  noteFailure("D2_FAILED_FINALIZATION");
                }

                // =============================
                // INVENTARIO FINAL
                // =============================

                try {
                  await observe(async (client) => {
                    const attempts = await discoverAttempts(client, reserved);

                    log.state.owned = {
                      ...structuredClone(reserved.owned),

                      assessment_attempts: attempts.map((row) => row.id),
                    };

                    // Conservar identificadores
                    // incluso en rutas fallidas.
                    log.save("d2-attempt-identities-observed");

                    if (log.state.failure !== undefined) {
                      return;
                    }

                    verifyAttempts(reserved, attempts);

                    const final = await inventory(client);

                    const historyAfter = await inventory(
                      client,
                      log.state.owned,
                    );

                    assertDelta(baseline, final, log.state.owned);

                    ensure(
                      sameInventory(baseline, historyAfter),

                      "D2_HISTORY_CHANGED",
                    );

                    log.state.final = final;

                    log.state.historyAfter = historyAfter;

                    log.state.persistence = true;
                  });

                  log.save("d2-final-observation-recorded");
                } catch {
                  noteFailure("D2_FINAL_OBSERVATION_FAILED");
                }
              }
            }

            ensure(
              log.state.failure === undefined &&
                log.state.persistence &&
                log.state.credentialsDisabled &&
                log.state.rollback &&
                log.state.raceVerified,

              "D2_INCOMPLETE_EXECUTION",
            );

            // =================================
            // LIMPIEZA Y CIERRE
            // =================================

            stage = "cleanup";

            await disconnectOnce();

            log.save("d2-cleanup-verified");

            stage = "closure";

            log.save("retained-and-verified");
          } catch {
            noteFailure("D2_FAILED_" + stage.toUpperCase());

            try {
              await disconnectOnce();
            } catch {
              noteFailure("D2_FAILED_CLEANUP");
            }

            try {
              log.save("d2-manual-reconciliation-required");
            } catch {
              // No reintentar escrituras academicas
              // ni liberar manualmente el bloqueo.
            }

            throw new Error("OFFICIAL_D2_FAILED_REVIEW_MANIFEST_NO_RETRY");
          }
        },
      );
    },

    disconnectOnce,
  );
}

export class AttemptWorkGate {
  private accepting = true;

  private readonly pending = new Set<Promise<unknown>>();

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (!this.accepting) {
      throw new Error("D2_HTTP_WORK_CLOSED");
    }

    const operation = Promise.resolve().then(work);

    this.pending.add(operation);

    try {
      return await operation;
    } finally {
      this.pending.delete(operation);
    }
  }

  async close(): Promise<void> {
    this.accepting = false;

    await Promise.allSettled([...this.pending]);
  }
}
