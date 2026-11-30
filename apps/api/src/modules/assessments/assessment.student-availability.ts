import type { AssessmentAvailability } from "./assessment.student-dto.js";

export interface AvailabilityInput {
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";

  publishedVersion: {
    maxAttempts: number;
    opensAt: Date | null;
    closesAt: Date | null;
  } | null;

  attemptsConsumed: number;

  openAttempt: {
    expiresAt: Date | null;
  } | null;

  serverNow: Date;
}

export interface AvailabilityResult {
  availability: AssessmentAvailability;
  attemptsConsumed: number;
  remainingAttempts: number;
  canStart: boolean;
  canResume: boolean;
}

export function evaluateAssessmentAvailability(
  input: AvailabilityInput,
): AvailabilityResult | null {
  const { status, publishedVersion, attemptsConsumed, openAttempt, serverNow } =
    input;

  // Los borradores no son visibles para estudiantes.
  if (status === "DRAFT" || !publishedVersion) {
    return null;
  }

  const now = serverNow.getTime();

  const remainingAttempts = Math.max(
    0,
    publishedVersion.maxAttempts - attemptsConsumed,
  );

  const hasResumableAttempt =
    openAttempt !== null &&
    (openAttempt.expiresAt === null || now < openAttempt.expiresAt.getTime());

  const result = (
    availability: AssessmentAvailability,
  ): AvailabilityResult => ({
    availability,
    attemptsConsumed,
    remainingAttempts,
    canStart: availability === "AVAILABLE",
    canResume: availability === "RESUMABLE",
  });

  // Un intento vigente tiene prioridad sobre el
  // cupo y las condiciones de la versión actual.
  if (hasResumableAttempt) {
    return result("RESUMABLE");
  }

  // Las archivadas no admiten nuevos intentos.
  if (status === "ARCHIVED") {
    return null;
  }

  // Apertura inclusiva.
  if (
    publishedVersion.opensAt !== null &&
    now < publishedVersion.opensAt.getTime()
  ) {
    return result("NOT_YET_OPEN");
  }

  // Cierre exclusivo.
  if (
    publishedVersion.closesAt !== null &&
    now >= publishedVersion.closesAt.getTime()
  ) {
    return result("CLOSED");
  }

  // Los intentos históricos consumen oportunidades.
  if (remainingAttempts === 0) {
    return result("ATTEMPTS_EXHAUSTED");
  }

  return result("AVAILABLE");
}
