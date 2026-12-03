import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { authorizeRun } from "./authorization.js";

import { observe, inventory } from "./database.js";

import {
  makePlan,
  journal,
  assertDelta,
  sameInventory,
  type Journal,
  type Owned,
} from "../official-draft/plan.js";

import { withExclusiveMaintenance } from "../official-draft/maintenance.js";

export type StudentRunPlan = ReturnType<typeof makePlan>;

type StudentFixtures = {
  owned: Owned;
};

type ExecutionContext<T extends StudentFixtures> = {
  plan: StudentRunPlan;
  fixtures: T;
  log: Journal;
};

const allowedTables = new Set([
  "users",
  "sessions",
  "courses",
  "course_levels",
  "course_units",
  "enrollments",
  "assessments",
  "assessment_versions",
  "assessment_questions",
  "assessment_options",
  "assessment_attempts",
  "assessment_responses",
  "assessment_submissions",
  "assessment_item_results",
  "assessment_grade_reviews",
  "audit_logs",
]);

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

export function validateOwned(owned: Owned, plan: StudentRunPlan): void {
  for (const [table, ids] of Object.entries(owned)) {
    ensure(allowedTables.has(table), "D1_UNAUTHORIZED_OWNED_TABLE");

    ensure(Array.isArray(ids), "D1_INVALID_OWNED_KEYS");

    ensure(
      new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      "D1_DUPLICATE_OWNED_KEY",
    );

    const composite =
      table === "assessment_responses" || table === "assessment_item_results";

    for (const id of ids) {
      const parts = id.split(":");

      ensure(
        parts.length === (composite ? 2 : 1) &&
          parts.every((part) => uuidV4.test(part)),
        "D1_INVALID_OWNED_KEY",
      );
    }
  }

  const required: [string, string][] = [
    ["users", plan.userId],
    ["courses", plan.courseId],
    ["course_levels", plan.levelId],
    ["course_units", plan.unitId],
  ];

  for (const [table, id] of required) {
    ensure(owned[table]?.includes(id), "D1_INCOMPLETE_OWNERSHIP_PLAN");
  }
}

export function evidence(
  log: Journal,
  kind: string,
  details: Record<string, unknown> = {},
): void {
  log.state.diagnostics ??= [];

  log.state.diagnostics.push({
    ...details,
    kind,
    ok: true,
  });

  log.save(kind + "-verified");
}

export async function withStudentRun<T extends StudentFixtures>(
  makeFixtures: (plan: StudentRunPlan) => T,
  work: (context: ExecutionContext<T>) => Promise<void>,
  finalize: (context: ExecutionContext<T>) => Promise<void>,
  root = resolve(".cache", "official-draft"),
  beforeClosure?: () => Promise<void>,
): Promise<void> {
  const { runId } = authorizeRun(process.env);

  // Compartir el directorio y los bloqueos
  // utilizados por B3, C3, C4 y C5.

  return withExclusiveMaintenance(
    root,

    async () => {
      const pendingLocks = [
        resolve(root, "active-run.lock"),
        resolve(root, "closure-in-progress"),
        root + ".closure-in-progress",
      ];

      ensure(
        !pendingLocks.some((path) => existsSync(path)),
        "D1_PENDING_EXECUTION",
      );

      ensure(!existsSync(resolve(root, runId)), "D1_RUN_ID_ALREADY_USED");

      const plan = makePlan(runId);

      // Esta función únicamente planifica
      // identificadores en memoria.

      const fixtures = makeFixtures(plan);

      validateOwned(fixtures.owned, plan);

      const plannedOwned: Owned = structuredClone(fixtures.owned);
      const reservedFixtures = structuredClone(fixtures);
      const reservedPlan = structuredClone(plan);

      const log = journal(plan, root);

      const context: ExecutionContext<T> = {
        plan,
        fixtures,
        log,
      };

      let stage = "reserve";

      try {
        log.state.owned = structuredClone(plannedOwned);

        log.state.diagnostics ??= [];

        log.state.diagnostics.push({
          kind: "execution-mode",
          mode: "D1",
        });

        log.save("d1-reserved");

        // 1. Inventario previo a cualquier escritura.

        stage = "baseline";

        log.state.baseline = await observe(async (client) => {
          const before = await inventory(client);
          const withoutPlanned = await inventory(client, plannedOwned);
          ensure(sameInventory(before, withoutPlanned), "D1_UUID_COLLISION");

          return before;
        });

        log.save("d1-baseline-recorded");

        // 2. Preparación y escenarios.
        // La finalización se intenta incluso
        // si work() produce una excepción.

        stage = "work";

        log.save("d1-before-fixtures");

        let workFailed = false;
        let finalizationFailed = false;
        let journalFailed = false;

        const saveDuringFinalization = (
          phase: string,
          operation:
            | "work-failure"
            | "before-finalization"
            | "finalization-failure",
        ): void => {
          try {
            log.save(phase);
          } catch {
            journalFailed = true;

            // Conservar el diagnóstico principal si ya existe.
            log.state.failure ??= "D1_FAILED_JOURNAL";

            log.state.diagnostics ??= [];

            log.state.diagnostics.push({
              kind: "d1-journal-failure",
              stage: operation,
              phase,
            });
          }
        };

        try {
          await work(context);
        } catch {
          workFailed = true;

          log.state.failure = "D1_FAILED_WORK";

          log.state.diagnostics!.push({
            kind: "d1-failure",
            stage: "work",
            phase: log.state.phase,
          });

          saveDuringFinalization(log.state.phase, "work-failure");
        } finally {
          // La finalización utiliza exclusivamente las
          // identidades reservadas antes de ejecutar work().
          stage = "finalization";

          saveDuringFinalization(
            "d1-before-credential-finalization",
            "before-finalization",
          );

          try {
            await finalize({
              ...context,
              plan: reservedPlan,
              fixtures: reservedFixtures,
            });
          } catch {
            finalizationFailed = true;

            log.state.failure ??= "D1_FAILED_FINALIZATION";

            log.state.diagnostics!.push({
              kind: "d1-failure",
              stage: "finalization",
              phase: log.state.phase,
            });

            saveDuringFinalization(log.state.phase, "finalization-failure");
          }
        }

        ensure(
          !workFailed && !finalizationFailed && !journalFailed,
          "D1_WORK_OR_FINALIZATION_FAILED",
        );

        // 3. Comprobar que las identidades
        // reservadas no fueron sustituidas.

        stage = "ownership";

        ensure(
          JSON.stringify(log.state.owned) === JSON.stringify(plannedOwned),
          "D1_OWNERSHIP_CHANGED",
        );

        ensure(
          JSON.stringify(fixtures.owned) === JSON.stringify(plannedOwned),
          "D1_FIXTURE_PLAN_CHANGED",
        );

        // 4. Exigir evidencia de escenarios.

        stage = "evidence";

        const requiredEvidence = [
          "d1-http",
          "d1-read-only",
          "d1-academic-unchanged",
          "d1-credentials-disabled",
        ];

        const diagnostics = log.state.diagnostics ?? [];

        for (const kind of requiredEvidence) {
          ensure(
            diagnostics.filter(
              (entry) =>
                Reflect.get(entry, "kind") === kind &&
                Reflect.get(entry, "ok") === true,
            ).length === 1,
            "D1_INCOMPLETE_EVIDENCE",
          );
        }

        ensure(log.state.credentialsDisabled, "D1_CREDENTIALS_NOT_DISABLED");
        const details: Record<string, Record<string, unknown>> = {
          "d1-http": { requests: 54 },
          "d1-read-only": {
            academicReads: 32,
            sameTransaction: true,
            isolation: "repeatable read",
          },
          "d1-academic-unchanged": { tables: 6, authRevocations: 3 },
          "d1-credentials-disabled": { users: 8, sessions: 10 },
        };
        for (const [kind, fields] of Object.entries(details)) {
          const entry = diagnostics.find(
            (d) => Reflect.get(d, "kind") === kind,
          )!;
          ensure(
            Object.entries(fields).every(
              ([key, value]) => Reflect.get(entry, key) === value,
            ),
            "D1_INCOMPLETE_EVIDENCE_DETAILS",
          );
        }
        ensure(!log.state.failure, "D1_PENDING_FAILURE");
        ensure(
          !log.state.rollback && !log.state.raceVerified,
          "D1_UNSUPPORTED_EVIDENCE",
        );

        // 5. Inventario final independiente.

        stage = "inventory";

        await observe(async (client) => {
          log.state.final = await inventory(client);

          log.state.historyAfter = await inventory(client, plannedOwned);
        });

        log.save("d1-final-inventory-recorded");

        assertDelta(log.state.baseline!, log.state.final!, plannedOwned);

        ensure(
          sameInventory(log.state.baseline!, log.state.historyAfter!),
          "D1_HISTORICAL_DATA_CHANGED",
        );

        // 6. Verificar presencia de todos
        // los registros planificados.

        for (const [table, ids] of Object.entries(plannedOwned)) {
          const finalCount = log.state.final?.[table]?.count;

          const historicalCount = log.state.historyAfter?.[table]?.count;

          ensure(
            finalCount !== undefined &&
              historicalCount !== undefined &&
              finalCount - historicalCount === ids.length,
            "D1_OWNED_ROWS_MISSING",
          );
        }

        log.state.persistence = true;

        log.save("d1-integrity-verified");

        // Completar la limpieza antes de certificar
        // el cierre de una ejecución HTTP oficial.

        if (beforeClosure) {
          stage = "cleanup";

          await beforeClosure();

          log.save("d1-http-cleanup-verified");
        }

        // Único punto de cierre exitoso.
        // journal() libera el bloqueo activo.

        stage = "closure";

        log.save("retained-and-verified");
      } catch {
        // Registrar únicamente el código de etapa.
        // No almacenar errores crudos de Prisma,
        // contraseñas, cookies ni URLs.

        log.state.failure ??= "D1_FAILED_" + stage.toUpperCase();

        // Preserve reconciliation evidence even after work/finalization fails.
        // Partial fixtures are reported, never accepted as a successful exact delta.
        if (log.state.baseline) {
          try {
            if (!log.state.final || !log.state.historyAfter)
              await observe(async (client) => {
                log.state.final = await inventory(client);
                log.state.historyAfter = await inventory(client, plannedOwned);
              });
            log.state.diagnostics!.push({
              kind: "d1-failure-inventory",
              historicalIntegrity: sameInventory(
                log.state.baseline,
                log.state.historyAfter!,
              ),
            });
          } catch {
            log.state.diagnostics!.push({
              kind: "d1-failure",
              stage: "failure-inventory",
            });
          }
        }

        log.save("d1-manual-reconciliation-required");

        throw new Error("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");
      }
    },
  );
}
