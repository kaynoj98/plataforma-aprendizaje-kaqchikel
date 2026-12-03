import type { PublicationRunMode } from "./authorization.js";

export interface PublicationAdminIdentity {
  readonly mode: PublicationRunMode;
  readonly runId: string;
  readonly userId: string;
}

export interface AcademicCredentialIdentity {
  readonly runId: string;
  readonly administratorId: string;
  readonly studentIds: readonly string[];
}

export interface CredentialUser {
  id: string;
  email: string;
  lastName: string;
}

export interface CredentialSession {
  id: string;
  userId: string;
  userAgent: string | null;
}

export interface PublicationAdminOwnership {
  userPresent: boolean;
  sessionIds: string[];
}

export interface AcademicCredentialOwnership {
  presentUserIds: string[];
}

const canonicalUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertPublicationAdminOwnership(
  identity: PublicationAdminIdentity,
  user: CredentialUser | null,
  sessions: readonly CredentialSession[],
): PublicationAdminOwnership {
  const { mode, runId, userId } = identity;

  if (
    !["C3", "C4", "C5"].includes(mode) ||
    !canonicalUuid.test(runId) ||
    !canonicalUuid.test(userId)
  ) {
    throw new Error("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");
  }

  const prefix = mode.toLowerCase();

  const expectedEmail = "official-" + prefix + "-" + runId + "@example.invalid";

  const expectedMarker = "official-" + prefix + ":" + runId;

  if (user === null) {
    if (sessions.length !== 0) {
      throw new Error("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");
    }

    return {
      userPresent: false,
      sessionIds: [],
    };
  }

  if (
    user.id !== userId ||
    user.email !== expectedEmail ||
    user.lastName !== runId
  ) {
    throw new Error("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");
  }

  const sessionIds = new Set<string>();

  for (const session of sessions) {
    if (
      !canonicalUuid.test(session.id) ||
      session.userId !== userId ||
      session.userAgent !== expectedMarker ||
      sessionIds.has(session.id)
    ) {
      throw new Error("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");
    }

    sessionIds.add(session.id);
  }

  return {
    userPresent: true,
    sessionIds: [...sessionIds],
  };
}

export function assertAcademicCredentialOwnership(
  identity: AcademicCredentialIdentity,
  users: readonly CredentialUser[],
  sessions: readonly CredentialSession[],
): AcademicCredentialOwnership {
  const { runId, administratorId, studentIds } = identity;

  const reservedIds = new Set(studentIds);

  if (
    !canonicalUuid.test(runId) ||
    !canonicalUuid.test(administratorId) ||
    studentIds.length !== 2 ||
    reservedIds.size !== 2 ||
    reservedIds.has(administratorId) ||
    studentIds.some((id) => !canonicalUuid.test(id))
  ) {
    throw new Error("OFFICIAL_C5_ACADEMIC_PLAN_INVALID");
  }

  const presentIds = new Set<string>();

  for (const user of users) {
    const expectedEmail =
      "official-c5-" + runId + "-" + user.id + "@example.invalid";

    if (
      !reservedIds.has(user.id) ||
      presentIds.has(user.id) ||
      user.email !== expectedEmail ||
      user.lastName !== runId
    ) {
      throw new Error("OFFICIAL_C5_ACADEMIC_OWNERSHIP");
    }

    presentIds.add(user.id);
  }

  if (sessions.length !== 0) {
    throw new Error("OFFICIAL_C5_UNEXPECTED_STUDENT_SESSION");
  }

  return {
    presentUserIds: [...presentIds],
  };
}
