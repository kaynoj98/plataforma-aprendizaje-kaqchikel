import type { PublicationRunMode } from "./authorization.js";

interface PublicationFinalizationSteps {
  mode: PublicationRunMode;

  fixtureAttempted: boolean;

  closeServer: () => Promise<void>;

  finalizeAdministrator: () => Promise<void>;

  finalizeAcademicUsers: () => Promise<void>;
}

export async function runPublicationFinalization(
  steps: PublicationFinalizationSteps,
): Promise<void> {
  const failures: Error[] = [];

  const {
    mode,
    fixtureAttempted,
    closeServer,
    finalizeAdministrator,
    finalizeAcademicUsers,
  } = steps;

  const attempt = async (
    operation: () => Promise<void>,
    code: string,
  ): Promise<void> => {
    try {
      await operation();
    } catch {
      failures.push(new Error(code));
    }
  };

  await attempt(closeServer, "OFFICIAL_PUBLICATION_SERVER_CLOSE_FAILED");

  if (fixtureAttempted) {
    await attempt(
      finalizeAdministrator,
      "OFFICIAL_PUBLICATION_ADMIN_FINALIZATION_FAILED",
    );

    if (mode === "C5") {
      await attempt(
        finalizeAcademicUsers,
        "OFFICIAL_PUBLICATION_ACADEMIC_FINALIZATION_FAILED",
      );
    }
  }

  if (failures.length !== 0) {
    throw new AggregateError(
      failures,
      "OFFICIAL_PUBLICATION_FINALIZATION_FAILED",
    );
  }
}
