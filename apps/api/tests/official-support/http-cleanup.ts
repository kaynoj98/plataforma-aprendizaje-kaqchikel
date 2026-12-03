import {
  withPreservedCleanup,
} from "./cleanup.js";

export type OfficialHttpCleanupScope =
  | "B3"
  | "PUBLICATION";

interface OfficialHttpCleanup {
  disconnect: () => Promise<void>;
  restoreConsole?: () => void;
}

const cleanupCodes = {
  B3: {
    disconnect:
      "OFFICIAL_B3_CLIENT_CLOSE_FAILED",

    restoreConsole:
      "OFFICIAL_B3_CONSOLE_RESTORE_FAILED",
  },

  PUBLICATION: {
    disconnect:
      "OFFICIAL_PUBLICATION_CLIENT_CLOSE_FAILED",

    restoreConsole:
      "OFFICIAL_PUBLICATION_CONSOLE_RESTORE_FAILED",
  },
} as const satisfies Record<
  OfficialHttpCleanupScope,
  {
    disconnect: string;
    restoreConsole: string;
  }
>;

export async function withOfficialHttpCleanup<T>(
  scope: OfficialHttpCleanupScope,
  work: () => Promise<T>,
  cleanup: OfficialHttpCleanup,
): Promise<T> {
  const codes = cleanupCodes[scope];

  return withPreservedCleanup(
    work,

    () =>
      withPreservedCleanup(
        async () => {
          try {
            await cleanup.disconnect();
          } catch {
            throw new Error(
              codes.disconnect,
            );
          }
        },

        () => {
          try {
            cleanup.restoreConsole?.();
          } catch {
            throw new Error(
              codes.restoreConsole,
            );
          }
        },
      ),
  );
}