import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { authorizeRun } from "./authorization.js";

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
};

export async function withPublicationRun(
  work: (context: ExecutionContext) => Promise<void>,
) {
  const { runId } = authorizeRun(process.env);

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

        log.save("c3-reserved");

        await work({
          plan,
          fixtures,
          log,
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

        assertDelta(state.baseline, state.final, state.owned);

        if (!sameInventory(state.baseline, state.historyAfter)) {
          throw new Error("OFFICIAL_C3_HISTORY_CHANGED");
        }

        log.save("retained-and-verified");
      } catch {
        log.save("c3-manual-reconciliation-required");

        throw new Error("OFFICIAL_C3_FAILED_REVIEW_MANIFEST_NO_RETRY");
      }
    },
  );
}
