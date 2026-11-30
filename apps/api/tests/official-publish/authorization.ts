import { readConfig } from "../official-support/isolation.js";
import { verifyWritePrivileges } from "../official-draft/authorization.js";

export const authorization = "C3_PUBLISH_RETAIN_SYNTHETIC_AND_AUDIT";
export const versionAuthorization = "C4_VERSION_RETAIN_SYNTHETIC_AND_AUDIT";
export const archiveAuthorization = "C5_ARCHIVE_RETAIN_SYNTHETIC_AND_AUDIT";
export type PublicationRunMode = "C3" | "C4" | "C5";
export function authorizeRun(env: NodeJS.ProcessEnv) {
  const uuidV4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  const c3Requested =
    env.OFFICIAL_C3_RUN_ID !== undefined ||
    env.OFFICIAL_C3_WRITE_AUTHORIZATION !== undefined;

  const c4Requested =
    env.OFFICIAL_C4_RUN_ID !== undefined ||
    env.OFFICIAL_C4_WRITE_AUTHORIZATION !== undefined;

  // Reject simultaneous or ambiguous authorization.

  const c5Requested = env.OFFICIAL_C5_RUN_ID !== undefined ||
    env.OFFICIAL_C5_WRITE_AUTHORIZATION !== undefined;
  if ([c3Requested, c4Requested, c5Requested].filter(Boolean).length > 1) {
    throw new Error("OFFICIAL_PUBLICATION_AMBIGUOUS_AUTHORIZATION");
  }

  if (c5Requested) {
    const runId = env.OFFICIAL_C5_RUN_ID;
    if (env.OFFICIAL_C5_WRITE_AUTHORIZATION !== archiveAuthorization ||
      !runId || !uuidV4.test(runId)) throw new Error("OFFICIAL_C5_NOT_AUTHORIZED");
    return { url: readConfig(env), runId: runId.toLowerCase(), mode: "C5" as const };
  }

  if (c4Requested) {
    const runId = env.OFFICIAL_C4_RUN_ID;

    if (
      env.OFFICIAL_C4_WRITE_AUTHORIZATION !== versionAuthorization ||
      !runId ||
      !uuidV4.test(runId)
    ) {
      throw new Error("OFFICIAL_C4_NOT_AUTHORIZED");
    }

    return {
      url: readConfig(env),
      runId: runId.toLowerCase(),
      mode: "C4" as const,
    };
  }

  const runId = env.OFFICIAL_C3_RUN_ID;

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
    mode: "C3" as const,
  };
}

export async function preflight(env: NodeJS.ProcessEnv) {
  const config = authorizeRun(env);

  await verifyWritePrivileges(config.url, config.mode === "C5");
  return config;
}
