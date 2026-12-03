import { resolve } from "node:path";
import { it } from "vitest";

import { runDraftExecution } from "./execution.js";

import { withOfficialExecutionBoundary } from "../official-support/execution-boundary.js";

// One sequential scenario, no retries.
// Durable journal precedes potentially ambiguous commits.

it("B3 real login, negatives, SQL rollback, one HTTP commit, retained audit and disabled credentials", () =>
  withOfficialExecutionBoundary(
    "B3",

    () => runDraftExecution(resolve(".cache", "official-draft")),
  ));
