import type { Journal } from "./plan.js";

import type { DraftCredentialOwnership } from "./credential-ownership.js";

const codes = {
  before: "OFFICIAL_B3_BEFORE_FINALIZATION_SAVE_FAILED",

  finalize: "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",

  mismatch: "OFFICIAL_B3_CREDENTIAL_EVIDENCE_MISMATCH",

  after: "OFFICIAL_B3_FINALIZATION_RESULT_SAVE_FAILED",
} as const;

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return (
    JSON.stringify([...first].sort()) === JSON.stringify([...second].sort())
  );
}

export async function finalizeDraftWithEvidence(
  log: Journal,
  finalize: () => Promise<DraftCredentialOwnership>,
): Promise<void> {
  const failures: Error[] = [];

  // Estos identificadores se utilizan únicamente
  // para comprobar la consistencia de evidencias.
  // No autorizan las escrituras del finalizador.

  const expectedSessions = [...(log.state.owned.sessions ?? [])];

  log.state.credentialsDisabled = false;

  log.state.diagnostics ??= [];

  const recordFailure = (code: string): void => {
    failures.push(new Error(code));

    log.state.failure ??= code;

    log.state.diagnostics!.push({
      kind: "b3-credential-evidence-failure",
      code,
    });
  };

  // 1. Intentar registrar la finalización.
  // Un fallo no debe impedir su ejecución.

  try {
    log.save("b3-before-credential-finalization");
  } catch {
    recordFailure(codes.before);
  }

  // 2. Ejecutar el finalizador una sola vez.

  let result: DraftCredentialOwnership | undefined;

  try {
    result = await finalize();
  } catch {
    recordFailure(codes.finalize);
  }

  // 3. Registrar únicamente el resultado
  // devuelto por un finalizador exitoso.

  if (result !== undefined) {
    log.state.owned.sessions = [...result.sessionIds];

    log.state.credentialsDisabled = result.userPresent;

    log.state.diagnostics!.push({
      kind: "b3-credential-finalization-verified",
      userPresent: result.userPresent,
      sessions: result.sessionIds.length,
    });

    // Una finalización parcial puede ser segura,
    // pero no constituye un resultado B3 completo.

    if (
      !result.userPresent ||
      expectedSessions.length !== 2 ||
      result.sessionIds.length !== 2 ||
      new Set(result.sessionIds).size !== 2 ||
      !sameIds(expectedSessions, result.sessionIds)
    ) {
      recordFailure(codes.mismatch);
    }
  }

  // 4. Intentar conservar el resultado.
  // No liberar el bloqueo ni declarar éxito.

  try {
    log.save(
      result !== undefined
        ? "b3-credential-finalization-verified"
        : "b3-credential-finalization-failed",
    );
  } catch {
    recordFailure(codes.after);
  }

  // 5. Informar todos los fallos sanitizados.

  if (failures.length !== 0) {
    throw new AggregateError(
      failures,
      "OFFICIAL_B3_CREDENTIAL_EVIDENCE_FAILED",
    );
  }
}
