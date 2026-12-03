export type OfficialExecutionScope =
  | "B3"
  | "PUBLICATION"
  | "D1";

const failureCodes = {
  B3: "OFFICIAL_B3_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",

  PUBLICATION:
    "OFFICIAL_PUBLICATION_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",

  D1: "OFFICIAL_D1_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
} as const satisfies Record<OfficialExecutionScope, string>;

export async function withOfficialExecutionBoundary<T>(
  scope: OfficialExecutionScope,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch {
    // El diagnóstico exterior utiliza exclusivamente
    // códigos definidos por la infraestructura.
    // No adjuntar mensajes, causas ni errores originales.
    throw new Error(failureCodes[scope]);
  }
}