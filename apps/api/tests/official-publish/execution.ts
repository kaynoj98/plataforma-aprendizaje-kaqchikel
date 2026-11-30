import { existsSync } from "node:fs";
import { assertArchiveEvidence } from "./archive-evidence.js";
import { resolve } from "node:path";
import { authorizeRun, type PublicationRunMode } from "./authorization.js";
import {
  makePlan,
  journal,
  assertDelta,
  sameInventory,
  type Journal,
} from "../official-draft/plan.js";
import { withExclusiveMaintenance } from "../official-draft/maintenance.js";
import {
  makePublicationFixtures,
  validatePublicationFixtures,
  type PublicationFixtures,
} from "./fixtures.js";

type ExecutionContext = {
  plan: ReturnType<typeof makePlan>;
  fixtures: PublicationFixtures;
  log: Journal;
  mode: PublicationRunMode;
};

export async function withPublicationRun(
  work: (context: ExecutionContext) => Promise<void>,
) {
  const { runId, mode } = authorizeRun(process.env);
  const root = resolve(".cache", "official-draft");

  return withExclusiveMaintenance(
    root,

    async () => {
      // Never start while another run needs reconciliation.

      if (
        existsSync(resolve(root, "active-run.lock")) ||
        existsSync(resolve(root, "closure-in-progress")) ||
        existsSync(root + ".closure-in-progress")
      ) {
        throw new Error("OFFICIAL_C3_PENDING_EXECUTION");
      }

      if (existsSync(resolve(root, runId))) {
        throw new Error("OFFICIAL_C3_RUN_ID_ALREADY_USED");
      }

      const plan = makePlan(runId);
      const fixtures = makePublicationFixtures();

      validatePublicationFixtures(fixtures);

      const log = journal(plan, root);

      try {
        log.state.plannedContent = fixtures.plannedContent;
        log.state.diagnostics ??= [];
        log.state.diagnostics.push({
          kind: "execution-mode",
          mode,
        });
        log.save(mode.toLowerCase() + "-reserved");

        await work({
          plan,
          fixtures,
          log,
          mode,
        });

        // Require evidence before releasing the active lock.

        const state = log.state;

        if (
          !state.rollback ||
          !state.persistence ||
          !state.raceVerified ||
          !state.credentialsDisabled ||
          !state.baseline ||
          !state.final ||
          !state.historyAfter
        ) {
          throw new Error("OFFICIAL_C3_INCOMPLETE_EVIDENCE");
        }

        if (mode === "C4") {
          const diagnostics = state.diagnostics ?? [];

          const hasEvidence = (expected: Record<string, unknown>) =>
            diagnostics.some((diagnostic) =>
              Object.entries(expected).every(
                ([key, value]) => Reflect.get(diagnostic, key) === value,
              ),
            );

          const requiredEvidence = [
            {
              kind: "version-creation-rollback",
              reachedAudit: true,
              duplicateRejected: true,
            },

            {
              kind: "version-rollback-verification",
              rollbackVerified: true,
              databaseUnchanged: true,
            },

            {
              kind: "version-creation",
              configurationPreserved: true,
              identifiersIndependent: true,
              rubricsRemapped: true,
              historicalContentPreserved: true,
              auditVerified: true,
            },

            {
              kind: "version-creation-race",
              raceVerified: true,
              historicalIntegrity: true,
            },

            {
              kind: "http",
              scenario: "c4-unpublished-assessment",
              expected: 409,
              actual: 409,
              domainMatches: true,
            },

            {
              kind: "http",
              scenario: "c4-stale-version-creation",
              expected: 409,
              actual: 409,
              domainMatches: true,
            },

            {
              kind: "http",
              scenario: "c4-existing-editable-draft",
              expected: 409,
              actual: 409,
              domainMatches: true,
            },
          ];

          if (
            !requiredEvidence.every(hasEvidence) ||
            !state.phases.includes("c4-version-scenarios-verified")
          ) {
            throw new Error("OFFICIAL_C4_INCOMPLETE_EVIDENCE");
          }
        }

        if (mode === "C5") assertArchiveEvidence(state);
        assertDelta(state.baseline, state.final, state.owned);

        if (!sameInventory(state.baseline, state.historyAfter)) {
          throw new Error("OFFICIAL_C3_HISTORY_CHANGED");
        }

        log.save("retained-and-verified");
      } catch (error) {
        if (!log.state.failure) {
          log.state.failure =
            error instanceof Error &&
            /^OFFICIAL_C[345]_[A-Z0-9_]+$/.test(error.message)
              ? error.message
              : `${mode}_UNCLASSIFIED_FAILURE`;
        }

        log.save(
          mode.toLowerCase() + "-manual-reconciliation-required",
        );

        throw new Error(`OFFICIAL_${mode}_FAILED_REVIEW_MANIFEST_NO_RETRY`);
      }
    },
  );
}
