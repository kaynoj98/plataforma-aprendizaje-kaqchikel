import type { Journal } from "./plan.js";
const domains = new Set(["VALIDATION_ERROR", "ASSESSMENT_REVISION_CONFLICT",
  "ASSESSMENT_FOREIGN_CONTENT", "ASSESSMENT_NO_EDITABLE_DRAFT", "CSRF_ORIGIN_DENIED"]);
const checks = new Set(["PUT", "PERSISTED_DEFINITION_MISMATCH", "REVISION", "TITLE",
  "AUDIT_COUNT", "AUDIT_CONTENT", "NEGATIVE_STATUS", "NEGATIVE_WROTE",
  "ROLLBACK_SQLSTATE_CONSTRAINT", "ROLLBACK_CHANGED_ROWS", "RACE_FAILED",
  "SEALED_CONTENT_CHANGED", "SEALED_VERSION_CHANGED"]);
export function safeFailure(error: unknown) {
  return error instanceof Error && checks.has(error.message) ? error.message : "UNCLASSIFIED_FAILURE";
}
export function httpDiagnostic(response: { status: number; body?: { error?: { code?: unknown } } }, expected: number | number[]) {
  const code = response.body?.error?.code;
  return { kind: "http", expected, actual: response.status,
    domain: typeof code === "string" && domains.has(code) ? code : "UNCLASSIFIED" };
}
export function recordHttp(log: Journal, response: Parameters<typeof httpDiagnostic>[0], expected: number | number[]) {
  log.state.diagnostics ??= [];
  const phases = new Set(["before-put-initial", "before-put-replacement", "before-put-removal",
    "before-put-incomplete", "before-put-restored", "before-race", "before-login",
    "before-second-login", "before-http-commit", "negative-sealed", "negative-foreign",
    "negative-revision", "negative-origin", "negative-multimedia"]);
  log.state.diagnostics.push({ phase: phases.has(log.state.phase) ? log.state.phase : "OTHER",
    ...httpDiagnostic(response, expected) });
  log.save();
}
export function sqlDiagnostic(error: unknown) {
  const codes = new Set(["23514", "23503", "23505", "42501", "40P01", "40001"]);
  const result = { kind: "sql", expected: "23514", actual: "UNCLASSIFIED",
    expectedConstraint: "assessment_versions_check", constraint: "UNCLASSIFIED" };
  const seen = new Set<unknown>();
  const scan = (v: unknown, depth = 0): void => {
    if (!v || depth > 8 || seen.has(v)) return;
    if (typeof v === "string") {
      if (codes.has(v)) result.actual = v;
      if (/\bassessment_versions_check\b/.test(v)) result.constraint = "assessment_versions_check";
    } else if (typeof v === "object") {
      seen.add(v);
      for (const k of Object.getOwnPropertyNames(v)) scan((v as Record<string, unknown>)[k], depth + 1);
    }
  };
  scan(error); return result;
}
