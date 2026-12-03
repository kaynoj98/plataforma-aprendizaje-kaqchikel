import type { PublicationRunMode } from "./authorization.js";

const recognizedFailureCodes = new Set<string>([
  // Evidencias terminales.
  "OFFICIAL_C3_HISTORY_CHANGED",
  "OFFICIAL_C3_INCOMPLETE_EVIDENCE",
  "OFFICIAL_C4_INCOMPLETE_EVIDENCE",
  "OFFICIAL_C5_INCOMPLETE_EVIDENCE",

  // Preparación y propiedad.
  "C3_UUID_COLLISION",
  "C3_RUN_ALREADY_EXISTS",
  "C3_INITIAL_OWNERSHIP_MISMATCH",

  // Autenticación y sesiones.
  "C3_FIRST_LOGIN_FAILED",
  "C3_SECOND_LOGIN_FAILED",
  "C3_COOKIE_CONFIGURATION",
  "C3_SESSIONS_NOT_INDEPENDENT",
  "C3_SESSION_COUNT",
  "C3_SESSION_OWNERSHIP",

  // Preparación y comprobaciones académicas.
  "C5_ACADEMIC_PLAN_INVALID",
  "C5_PROBE_CHANGED_DATABASE",
  "C5_ARCHIVED_START_WRONG_REJECTION",
]);

export function safePublicationFailure(
  mode: PublicationRunMode,
  error: unknown,
): string {
  const fallback = `${mode}_UNCLASSIFIED_FAILURE`;

  try {
    if (!(error instanceof Error)) {
      return fallback;
    }

    const message = error.message;

    if (recognizedFailureCodes.has(message)) {
      return message;
    }

    return fallback;
  } catch {
    return fallback;
  }
}
