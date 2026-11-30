import { readConfig } from "../official-support/isolation.js";
import { verifyWritePrivileges } from "../official-draft/authorization.js";

export const authorization = "C3_PUBLISH_RETAIN_SYNTHETIC_AND_AUDIT";
export function authorizeRun(env: NodeJS.ProcessEnv) {
  const runId = env.OFFICIAL_C3_RUN_ID;

  const uuidV4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (
    env.OFFICIAL_C3_WRITE_AUTHORIZATION !== authorization ||
    !runId ||
    !uuidV4.test(runId)
  ) {
    throw new Error("OFFICIAL_C3_NOT_AUTHORIZED");
  }

  return {
    url: readConfig(env),
    runId: runId.toLowerCase(),
  };
}

export async function preflight(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env);

  await verifyWritePrivileges(config.url);

  return config;
}
