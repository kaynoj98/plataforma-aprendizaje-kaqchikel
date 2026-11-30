import { readConfig } from "../official-support/isolation.js";

import { verifyWritePrivileges } from "../official-draft/authorization.js";

export const authorization = "D1_STUDENT_READ_RETAIN_SYNTHETIC";

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function authorizeRun(env: NodeJS.ProcessEnv) {
  // No permitir autorizaciones simultáneas
  // de otras etapas oficiales.

  const conflictingAuthorization = Object.keys(env).some((key) => {
    if (
      key === "OFFICIAL_D1_RUN_ID" ||
      key === "OFFICIAL_D1_WRITE_AUTHORIZATION"
    ) {
      return false;
    }

    return (
      /^OFFICIAL_.*_(RUN_ID|AUTHORIZATION)$/.test(key) && env[key] !== undefined
    );
  });

  if (conflictingAuthorization) {
    throw new Error("OFFICIAL_D1_AMBIGUOUS_AUTHORIZATION");
  }

  const runId = env.OFFICIAL_D1_RUN_ID;

  if (
    env.OFFICIAL_D1_WRITE_AUTHORIZATION !== authorization ||
    !runId ||
    !uuidV4.test(runId)
  ) {
    throw new Error("OFFICIAL_D1_NOT_AUTHORIZED");
  }

  return {
    url: readConfig(env),
    runId: runId.toLowerCase(),
  };
}

export async function preflight(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env);

  // Reutilizar los controles de identidad,
  // migración y privilegios académicos de C5.
  // Esta función no concede permisos.

  await verifyWritePrivileges(config.url, true);

  return config;
}
