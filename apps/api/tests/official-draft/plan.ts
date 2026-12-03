import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { reconciledReceipt } from "./reconciliation.js";
import { reconciledPublicationReceipt } from "../official-publish/reconciliation.js";

export type Inventory = Record<string, { count: number; hash: string }>;
export type Owned = Record<string, string[]>;
export function isExpectedRollback(error: unknown): boolean {
  const seen = new Set<unknown>();
  const values: string[] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 8 || value === null || seen.has(value)) return;
    if (typeof value === "string") {
      values.push(value);
      return;
    }
    if (typeof value !== "object") return;
    seen.add(value);
    for (const key of Object.getOwnPropertyNames(value))
      visit((value as Record<string, unknown>)[key], depth + 1);
  };
  visit(error);
  return (
    values.includes("23514") &&
    values.some((value) => /\bassessment_versions_check\b/.test(value))
  );
}
export function makePlan(runId: string) {
  return {
    runId,
    userId: randomUUID(),
    courseId: randomUUID(),
    levelId: randomUUID(),
    unitId: randomUUID(),
  };
}
export function sameInventory(a: Inventory, b: Inventory) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function assertDelta(before: Inventory, after: Inventory, owned: Owned) {
  if (
    JSON.stringify(Object.keys(before)) !==
      JSON.stringify(Object.keys(after)) ||
    Object.entries(before).some(
      ([table, value]) =>
        after[table]?.count !== value.count + (owned[table]?.length ?? 0),
    )
  ) {
    throw new Error("OFFICIAL_B3_UNEXPECTED_INVENTORY_DELTA");
  }
}

export function journal(
  plan: ReturnType<typeof makePlan>,
  root = resolve(".cache", "official-draft"),
) {
  if (existsSync(resolve(root) + ".closure-in-progress")) {
    throw new Error("OFFICIAL_B3_RECONCILIATION_REQUIRED");
  }

  mkdirSync(root, { recursive: true });

  // An interrupted run blocks even a different run UUID
  // until explicit manual reconciliation.

  for (const entry of readdirSync(root, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory()) {
      throw new Error("OFFICIAL_B3_UNREVIEWED_JOURNAL_ENTRY");
    }

    const previous = JSON.parse(
      readFileSync(resolve(root, entry.name, "manifest.json"), "utf8"),
    ) as {
      phase?: string;
      failure?: unknown;
    };

    const previousDirectory = resolve(root, entry.name);

    const completedWithoutFailure =
      previous.phase === "retained-and-verified" &&
      previous.failure === undefined;

    if (
      !completedWithoutFailure &&
      !reconciledReceipt(previousDirectory) &&
      !reconciledPublicationReceipt(previousDirectory)
    ) {
      throw new Error("OFFICIAL_B3_RECONCILIATION_REQUIRED");
    }
  }

  const lock = resolve(root, "active-run.lock");
  writeFileSync(lock, plan.runId, { flag: "wx", mode: 0o600 }); // Cross-process exclusion.

  const dir = resolve(root, plan.runId);
  mkdirSync(dir); // Exclusive reservation: even a completed run ID cannot be reused.

  const state: {
    runId: string;
    phase: string;
    phases: string[];
    owned: Owned;
    baseline?: Inventory;
    final?: Inventory;
    historyAfter?: Inventory;
    rollback: boolean;
    persistence: boolean;
    credentialsDisabled: boolean;
    plannedContent?: { questionId: string; optionIds: string[] }[];
    draftRollback?: boolean;
    raceVerified?: boolean;
    diagnostics?: object[];
    failure?: string;
  } = {
    runId: plan.runId,
    phase: "reserved",
    phases: [],
    rollback: false,
    persistence: false,
    credentialsDisabled: false,
    owned: {
      users: [plan.userId],
      courses: [plan.courseId],
      course_levels: [plan.levelId],
      course_units: [plan.unitId],
      sessions: [],
      assessments: [],
      assessment_versions: [],
      audit_logs: [],
    },
  };
  const file = resolve(dir, "manifest.json");

  const assertActiveLockOwner = (): void => {
    let owner: string;

    try {
      owner = readFileSync(lock, "utf8");
    } catch {
      throw new Error("OFFICIAL_B3_ACTIVE_LOCK_UNAVAILABLE");
    }

    if (owner !== plan.runId) {
      throw new Error("OFFICIAL_B3_ACTIVE_LOCK_OWNERSHIP_CHANGED");
    }
  };

  const save = (phase = state.phase) => {
    const closing = phase === "retained-and-verified";

    if (closing) {
      if (state.failure !== undefined) {
        throw new Error("OFFICIAL_B3_TERMINAL_FAILURE_PRESENT");
      }

      assertActiveLockOwner();
    }

    const nextState = {
      ...state,
      phase,
      phases: [...state.phases, phase],
    };

    writeFileSync(file + ".tmp", JSON.stringify(nextState, null, 2), {
      mode: 0o600,
    });

    renameSync(file + ".tmp", file);

    // Actualizar la fase únicamente después
    // de guardar correctamente el manifiesto.
    state.phase = phase;
    state.phases.push(phase);

    if (closing) {
      // No liberar un bloqueo sustituido.
      assertActiveLockOwner();

      unlinkSync(lock);
    }
  };
  save();
  return { state, save };
}
export type Journal = ReturnType<typeof journal>;
