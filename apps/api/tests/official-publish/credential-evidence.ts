import type { Journal } from "../official-draft/plan.js";

import type {
  AcademicCredentialIdentity,
  AcademicCredentialOwnership,
  PublicationAdminOwnership,
} from "./credential-ownership.js";

type CredentialGroup = "administrator" | "academic";

const codes = {
  before: "OFFICIAL_PUBLICATION_BEFORE_FINALIZATION_SAVE_FAILED",

  finalize: "OFFICIAL_PUBLICATION_CREDENTIAL_FINALIZATION_FAILED",

  mismatch: "OFFICIAL_PUBLICATION_CREDENTIAL_EVIDENCE_MISMATCH",

  after: "OFFICIAL_PUBLICATION_FINALIZATION_RESULT_SAVE_FAILED",
} as const;

const phases = {
  administrator: {
    before: "c3-before-admin-credential-finalization",
    verified: "c3-admin-credential-finalization-verified",
    incomplete: "c3-admin-credential-finalization-incomplete",
    failed: "c3-admin-credential-finalization-failed",
  },

  academic: {
    before: "c5-before-academic-credential-finalization",
    verified: "c5-students-disabled-verified",
    incomplete: "c5-academic-credential-finalization-incomplete",
    failed: "c5-academic-credential-finalization-failed",
  },
} as const;

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return (
    JSON.stringify([...first].sort()) === JSON.stringify([...second].sort())
  );
}

async function recordCredentialEvidence<T>(
  log: Journal,
  group: CredentialGroup,
  finalize: () => Promise<T>,
  applyResult: (result: T) => boolean,
): Promise<void> {
  const failures: Error[] = [];

  const selected = phases[group];

  log.state.diagnostics ??= [];

  const recordFailure = (code: string): void => {
    failures.push(new Error(code));

    log.state.failure ??= code;

    log.state.diagnostics!.push({
      kind: "publication-credential-evidence-failure",
      group,
      code,
    });
  };

  // El fallo de almacenamiento no debe
  // impedir finalizar credenciales propias.

  try {
    log.save(selected.before);
  } catch {
    recordFailure(codes.before);
  }

  let resultPhase: string = selected.failed;

  try {
    const result = await finalize();

    const complete = applyResult(result);

    resultPhase = complete ? selected.verified : selected.incomplete;

    if (!complete) {
      recordFailure(codes.mismatch);
    }
  } catch {
    recordFailure(codes.finalize);
  }

  // Intentar guardar el resultado una sola vez.

  try {
    log.save(resultPhase);
  } catch {
    recordFailure(codes.after);
  }

  if (failures.length !== 0) {
    throw new AggregateError(
      failures,
      "OFFICIAL_PUBLICATION_CREDENTIAL_EVIDENCE_FAILED",
    );
  }
}

export async function finalizePublicationAdminWithEvidence(
  log: Journal,

  expectedSessionIds: readonly string[],

  finalize: () => Promise<PublicationAdminOwnership>,
): Promise<void> {
  // Copias independientes para comprobar
  // la consistencia de las evidencias.

  const expected = [...expectedSessionIds];

  const recorded = [...(log.state.owned.sessions ?? [])];

  return recordCredentialEvidence(
    log,

    "administrator",

    finalize,

    (result) => {
      const complete =
        result.userPresent &&
        expected.length === 2 &&
        new Set(expected).size === 2 &&
        result.sessionIds.length === 2 &&
        new Set(result.sessionIds).size === 2 &&
        sameIds(expected, recorded) &&
        sameIds(expected, result.sessionIds);

      // Registrar únicamente sesiones verificadas.
      // No utilizar estos IDs para autorizar escrituras.

      log.state.owned.sessions = [...result.sessionIds];

      log.state.diagnostics!.push({
        kind: "publication-admin-credential-result",
        userPresent: result.userPresent,
        sessions: result.sessionIds.length,
        complete,
      });

      return complete;
    },
  );
}

export async function finalizePublicationAcademicWithEvidence(
  log: Journal,

  identity: AcademicCredentialIdentity,

  finalize: () => Promise<AcademicCredentialOwnership>,
): Promise<void> {
  const expected = [...identity.studentIds];

  const expectedUsers = [identity.administratorId, ...expected];

  const recordedUsers = [...(log.state.owned.users ?? [])];

  return recordCredentialEvidence(
    log,

    "academic",

    finalize,

    (result) => {
      const complete =
        expected.length === 2 &&
        new Set(expected).size === 2 &&
        !expected.includes(identity.administratorId) &&
        result.presentUserIds.length === 2 &&
        new Set(result.presentUserIds).size === 2 &&
        sameIds(expected, result.presentUserIds) &&
        sameIds(expectedUsers, recordedUsers);

      log.state.diagnostics!.push({
        kind: "publication-academic-credential-result",
        students: result.presentUserIds.length,
        complete,
      });

      // Conservar el inventario planificado.
      // No eliminar IDs de estudiantes ausentes
      // ni sustituirlos por IDs inesperados.

      if (complete) {
        log.state.diagnostics!.push({
          kind: "c5-students-disabled",
          students: 2,
          ok: true,
        });
      }

      return complete;
    },
  );
}
