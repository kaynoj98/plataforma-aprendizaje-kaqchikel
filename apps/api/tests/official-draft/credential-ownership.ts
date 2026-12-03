export interface DraftCredentialIdentity {
  readonly runId: string;
  readonly userId: string;
}

export interface DraftCredentialUser {
  id: string;
  email: string;
  lastName: string;
}

export interface DraftCredentialSession {
  id: string;
  userId: string;
  userAgent: string | null;
}

export interface DraftCredentialOwnership {
  userPresent: boolean;
  sessionIds: string[];
}

const canonicalUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertDraftCredentialOwnership(
  identity: DraftCredentialIdentity,
  user: DraftCredentialUser | null,
  sessions: readonly DraftCredentialSession[],
): DraftCredentialOwnership {
  const expectedEmail =
    "official-b3-" +
    identity.runId +
    "@example.invalid";

  const expectedMarker =
    "official-b3:" + identity.runId;

  if (user === null) {
    if (sessions.length !== 0) {
      throw new Error(
        "OFFICIAL_B3_SESSION_OWNERSHIP",
      );
    }

    return {
      userPresent: false,
      sessionIds: [],
    };
  }

  if (
    user.id !== identity.userId ||
    user.email !== expectedEmail ||
    user.lastName !== identity.runId
  ) {
    throw new Error(
      "OFFICIAL_B3_USER_OWNERSHIP",
    );
  }

  const sessionIds = new Set<string>();

  for (const session of sessions) {
    if (
      !canonicalUuid.test(session.id) ||
      session.userId !== identity.userId ||
      session.userAgent !== expectedMarker ||
      sessionIds.has(session.id)
    ) {
      throw new Error(
        "OFFICIAL_B3_SESSION_OWNERSHIP",
      );
    }

    sessionIds.add(session.id);
  }

  return {
    userPresent: true,
    sessionIds: [...sessionIds],
  };
}
