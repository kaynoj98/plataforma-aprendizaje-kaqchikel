interface DraftFinalizationSteps {
  fixtureAttempted: boolean;

  closePrimary: () => Promise<void>;

  closeSecondary: () => Promise<void>;

  finalizeCredentials: () => Promise<void>;
}

export async function runDraftFinalization(
  steps: DraftFinalizationSteps,
): Promise<void> {
  const failures: Error[] = [];

  const attempt = async (
    work: () => Promise<void>,
    code: string,
  ): Promise<void> => {
    try {
      await work();
    } catch {
      failures.push(new Error(code));
    }
  };

  await attempt(
    steps.closePrimary,
    "OFFICIAL_B3_PRIMARY_SERVER_CLOSE_FAILED",
  );

  await attempt(
    steps.closeSecondary,
    "OFFICIAL_B3_SECONDARY_SERVER_CLOSE_FAILED",
  );

  if (steps.fixtureAttempted) {
    await attempt(
      steps.finalizeCredentials,
      "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",
    );
  }

  if (failures.length !== 0) {
    throw new AggregateError(
      failures,
      "OFFICIAL_B3_FINALIZATION_FAILED",
    );
  }
}