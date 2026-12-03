import { randomBytes } from "node:crypto";
import argon2 from "argon2";

import type { Prisma } from "../../src/generated/prisma/client.js";

import { checked, observe } from "./database.js";

import {
  assertPublicationAdminOwnership,
  assertAcademicCredentialOwnership,
  type PublicationAdminIdentity,
  type AcademicCredentialIdentity,
  type PublicationAdminOwnership,
  type AcademicCredentialOwnership,
  type CredentialUser,
  type CredentialSession,
} from "./credential-ownership.js";

interface VerifiedUser extends CredentialUser {
  status: string;
  disabled: boolean;
  hashMatches: boolean;
}

interface VerifiedSession extends CredentialSession {
  revoked: boolean;
}

const COUNT_ERROR = "OFFICIAL_PUBLICATION_FINALIZATION_COUNT";

const VERIFY_ERROR = "OFFICIAL_PUBLICATION_CREDENTIAL_VERIFICATION";

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return (
    JSON.stringify([...first].sort()) === JSON.stringify([...second].sort())
  );
}

async function makeDisabledHash(): Promise<string> {
  return argon2.hash(randomBytes(48).toString("hex"), {
    type: argon2.argon2id,
  });
}

async function lockCredentials(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
): Promise<void> {
  const ordered = [...ids].sort();

  // Primero bloquear todos los usuarios.

  for (const id of ordered) {
    await tx.$queryRaw`
      SELECT id
      FROM users
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;
  }

  // Después bloquear sus sesiones existentes.

  for (const id of ordered) {
    await tx.$queryRaw`
      SELECT id
      FROM sessions
      WHERE user_id = ${id}::uuid
      ORDER BY id
      FOR UPDATE
    `;
  }
}

async function readCredentials(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
) {
  const users = await tx.user.findMany({
    where: {
      id: {
        in: [...ids],
      },
    },

    select: {
      id: true,
      email: true,
      lastName: true,
    },
  });

  const sessions = await tx.session.findMany({
    where: {
      userId: {
        in: [...ids],
      },
    },

    select: {
      id: true,
      userId: true,
      userAgent: true,
    },
  });

  return { users, sessions };
}

async function disableUsers(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
  disabledHash: string,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }

  const result = await tx.user.updateMany({
    where: {
      id: {
        in: [...ids],
      },
    },

    data: {
      status: "DISABLED",
      disabledAt: new Date(),
      passwordHash: disabledHash,
    },
  });

  if (result.count !== ids.length) {
    throw new Error(COUNT_ERROR);
  }
}

async function observeCredentials(
  ids: readonly string[],
  disabledHash: string,
) {
  return observe(async (client) => {
    const users = await client.query<VerifiedUser>(
      `
        SELECT
          id,
          email,
          last_name AS "lastName",
          status,
          disabled_at IS NOT NULL AS disabled,
          password_hash = $2 AS "hashMatches"
        FROM users
        WHERE id = ANY($1::uuid[])
        ORDER BY id
      `,
      [[...ids], disabledHash],
    );

    const sessions = await client.query<VerifiedSession>(
      `
          SELECT
            id,
            user_id AS "userId",
            user_agent AS "userAgent",
            revoked_at IS NOT NULL AS revoked
          FROM sessions
          WHERE user_id = ANY($1::uuid[])
          ORDER BY id
        `,
      [[...ids]],
    );

    return {
      users: users.rows,
      sessions: sessions.rows,
    };
  });
}

function assertDisabledUsers(users: readonly VerifiedUser[]): void {
  if (
    users.some(
      (user) =>
        user.status !== "DISABLED" ||
        user.disabled !== true ||
        user.hashMatches !== true,
    )
  ) {
    throw new Error(VERIFY_ERROR);
  }
}

function singleAdministrator<T>(users: readonly T[]): T | null {
  if (users.length > 1) {
    throw new Error("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");
  }

  return users[0] ?? null;
}

// Finalización administrativa C3, C4 y C5.

export async function finalizePublicationAdministrator(
  identity: PublicationAdminIdentity,
): Promise<PublicationAdminOwnership> {
  const reserved = Object.freeze({
    mode: identity.mode,
    runId: identity.runId,
    userId: identity.userId,
  });

  // Validar la identidad antes de conectar.

  assertPublicationAdminOwnership(reserved, null, []);

  const ids = [reserved.userId];

  const marker =
    "official-" + reserved.mode.toLowerCase() + ":" + reserved.runId;

  const disabledHash = await makeDisabledHash();

  const changed = await checked(async (tx) => {
    await lockCredentials(tx, ids);

    const { users, sessions } = await readCredentials(tx, ids);

    const ownership = assertPublicationAdminOwnership(
      reserved,
      singleAdministrator(users),
      sessions,
    );

    if (!ownership.userPresent) {
      return ownership;
    }

    await disableUsers(tx, ids, disabledHash);

    if (ownership.sessionIds.length !== 0) {
      const result = await tx.session.updateMany({
        where: {
          userId: reserved.userId,

          id: {
            in: ownership.sessionIds,
          },

          userAgent: marker,
        },

        data: {
          revokedAt: new Date(),
        },
      });

      if (result.count !== ownership.sessionIds.length) {
        throw new Error(COUNT_ERROR);
      }
    }

    return ownership;
  });

  const observed = await observeCredentials(ids, disabledHash);

  const verified = assertPublicationAdminOwnership(
    reserved,
    singleAdministrator(observed.users),
    observed.sessions,
  );

  assertDisabledUsers(observed.users);

  if (
    changed.userPresent !== verified.userPresent ||
    !sameIds(changed.sessionIds, verified.sessionIds) ||
    observed.sessions.some((session) => session.revoked !== true)
  ) {
    throw new Error(VERIFY_ERROR);
  }

  return changed;
}

// Finalización de estudiantes C5.

export async function finalizePublicationAcademicUsers(
  identity: AcademicCredentialIdentity,
): Promise<AcademicCredentialOwnership> {
  const reserved = Object.freeze({
    runId: identity.runId,

    administratorId: identity.administratorId,

    studentIds: Object.freeze([...identity.studentIds]),
  });

  // Validar el plan antes de conectar.

  assertAcademicCredentialOwnership(reserved, [], []);

  const ids = [...reserved.studentIds];

  const disabledHash = await makeDisabledHash();

  const changed = await checked(async (tx) => {
    await lockCredentials(tx, ids);

    const { users, sessions } = await readCredentials(tx, ids);

    const ownership = assertAcademicCredentialOwnership(
      reserved,
      users,
      sessions,
    );

    await disableUsers(tx, ownership.presentUserIds, disabledHash);

    return ownership;
  });

  const observed = await observeCredentials(ids, disabledHash);

  const verified = assertAcademicCredentialOwnership(
    reserved,
    observed.users,
    observed.sessions,
  );

  assertDisabledUsers(observed.users);

  if (!sameIds(changed.presentUserIds, verified.presentUserIds)) {
    throw new Error(VERIFY_ERROR);
  }

  return changed;
}
