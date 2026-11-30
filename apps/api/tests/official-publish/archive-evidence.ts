import type { Journal } from "../official-draft/plan.js";

export function isArchivedStartRejection(error: unknown): boolean {
  const seen = new Set<unknown>();
  function visit(value: unknown, depth: number): boolean {
    if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return false;
    seen.add(value);
    const row = value as Record<string, unknown>;
    const code = row.originalCode ?? row.code ?? row.sqlState;
    const message = row.originalMessage ?? row.message;
    if (code === "23514" && typeof message === "string" &&
      /^(?:ERROR: )?Inicio no autorizado$/.test(message)) return true;
    return Object.getOwnPropertyNames(row).some(key => visit(row[key], depth + 1));
  }
  return visit(error, 0);
}

export const archiveEvidence = [
  "c5-archive-primary", "c5-archive-secondary", "c5-rollback",
  "c5-post-rollback", "c5-double-race", "c5-mixed-race",
  "c5-academic-preserved", "c5-start-positive", "c5-start-rejected",
  "c5-negatives", "c5-read-contracts", "c5-students-disabled",
] as const;
export const archiveNegativeCases = [
  "c5-draft", "c5-stale", "c5-already-archived", "c5-missing-reason",
  "c5-invalid-reason", "c5-edit-archived", "c5-publish-archived", "c5-version-archived",
] as const;

export function archiveExpectedCounts(editWon: boolean): Record<string, number> {
  return {
    users: 3, courses: 1, course_levels: 1, course_units: 1, sessions: 2,
    enrollments: 2, assessments: 2, assessment_versions: 4,
    assessment_questions: 4, assessment_options: 8, audit_logs: editWon ? 11 : 10,
    assessment_attempts: 2, assessment_responses: 2, assessment_submissions: 1,
    assessment_item_results: 1, assessment_grade_reviews: 1,
  };
}
export function assertArchiveEvidence(state: Journal["state"]) {
  const diagnostics = state.diagnostics ?? [];
  const entries = diagnostics as Record<string, unknown>[];
  const mixed = entries.filter(d => d.kind === "c5-mixed-race");
  const fail = () => { throw new Error("OFFICIAL_C5_INCOMPLETE_EVIDENCE"); };
  if (mixed.length !== 1 || typeof mixed[0]?.editWon !== "boolean") fail();
  for (const kind of archiveEvidence) {
    const matching = entries.filter(d => d.kind === kind);
    if (matching.length !== 1 || matching[0]?.ok !== true) fail();
  }
  for (const scenario of archiveNegativeCases) {
    const status = scenario === "c5-missing-reason" || scenario === "c5-invalid-reason" ? 400 : 409;
    if (!entries.some(d => d.kind === "http" && d.scenario === scenario &&
      d.actual === status && d.expected === status && d.domainMatches === true)) fail();
  }
  const requiredDetails: Record<string, Record<string, unknown>> = {
    "c5-archive-primary": { reasonAudited: true, versionsPreserved: true, draftPreserved: true },
    "c5-archive-secondary": { reasonAudited: true, versionsPreserved: true, draftPreserved: true },
    "c5-rollback": { reachedAudit: true, duplicateRejected: true, databaseUnchanged: true },
    "c5-double-race": { bothWaitersObserved: true },
    "c5-mixed-race": { bothWaitersObserved: true },
    "c5-academic-preserved": { open: true, submitted: true, responses: true, receipts: true, results: true, reviews: true },
    "c5-start-positive": { rolledBack: true },
    "c5-start-rejected": { sqlstate: "23514", expectedMessage: true, databaseUnchanged: true },
  };
  for (const [kind, details] of Object.entries(requiredDetails)) {
    const entry = entries.find(d => d.kind === kind)!;
    if (!Object.entries(details).every(([key, value]) => entry[key] === value)) fail();
  }
  for (const kind of ["c5-double-race", "c5-mixed-race"]) {
    const statuses = entries.find(d => d.kind === kind)?.statuses;
    if (!Array.isArray(statuses) || statuses.length !== 2 ||
      [...statuses].sort().join(",") !== "200,409") fail();
  }
  const mixedStatuses = mixed[0]!.statuses as number[];
  if (mixed[0]!.editWon !== (mixedStatuses[1] === 200)) fail();
  if (!state.phases.includes("c5-scenarios-verified")) fail();
  const expected = archiveExpectedCounts(mixed[0]!.editWon as boolean);
  const actual = state.owned;
  if (Object.keys(actual).some(k => !(k in expected) && actual[k]!.length !== 0)) fail();
  for (const [table, count] of Object.entries(expected)) {
    const ids = actual[table] ?? [];
    if (ids.length !== count || new Set(ids).size !== count) fail();
  }
}
