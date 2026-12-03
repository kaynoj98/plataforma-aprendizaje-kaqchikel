import { randomBytes } from "node:crypto";
import argon2 from "argon2";

import { checked, observe } from "./database.js";

import {
  assertDraftCredentialOwnership,
  type DraftCredentialIdentity,
  type DraftCredentialOwnership,
  type DraftCredentialUser,
  type DraftCredentialSession,
} from "./credential-ownership.js";

interface VerifiedUser extends DraftCredentialUser {
  status: string;
  disabled: boolean;
  hashMatches: boolean;
}

interface VerifiedSession extends DraftCredentialSession {
  revoked: boolean;
}

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return (
    JSON.stringify([...first].sort()) === JSON.stringify([...second].sort())
  );
}

export async function finalizeDraftCredentials(
  identity: DraftCredentialIdentity,
): Promise<DraftCredentialOwnership> {
  const reservedIdentity = {
    runId: identity.runId,

    userId: identity.userId,
  };

  const { runId, userId } = reservedIdentity;

  const marker = "official-b3:" + runId;

  const disabledHash = await argon2.hash(
    randomBytes(48).toString("hex"),

    {
      type: argon2.argon2id,
    },
  );

  const changed = await checked(async (tx) => {
    // Bloquear las identidades antes
    // de consultar y modificar sus datos.

    await tx.$queryRaw`
        SELECT id
        FROM users
        WHERE id = ${userId}::uuid
        FOR UPDATE
      `;

    await tx.$queryRaw`
        SELECT id
        FROM sessions
        WHERE user_id = ${userId}::uuid
        ORDER BY id
        FOR UPDATE
      `;

    const user = await tx.user.findUnique({
      where: {
        id: userId,
      },

      select: {
        id: true,
        email: true,
        lastName: true,
      },
    });

    const sessions = await tx.session.findMany({
      where: {
        userId,
      },

      select: {
        id: true,
        userId: true,
        userAgent: true,
      },
    });

    const ownership = assertDraftCredentialOwnership(
      reservedIdentity,
      user,
      sessions,
    );

    // Una preparación totalmente revertida
    // no necesita modificaciones.

    if (!ownership.userPresent) {
      return ownership;
    }

    const userResult = await tx.user.updateMany({
      where: {
        id: userId,
      },

      data: {
        status: "DISABLED",

        disabledAt: new Date(),

        passwordHash: disabledHash,
      },
    });

    if (userResult.count !== 1) {
      throw new Error("OFFICIAL_B3_FINALIZATION_COUNT");
    }

    if (ownership.sessionIds.length !== 0) {
      const sessionResult = await tx.session.updateMany({
        where: {
          userId,

          id: {
            in: ownership.sessionIds,
          },

          userAgent: marker,
        },

        data: {
          revokedAt: new Date(),
        },
      });

      if (sessionResult.count !== ownership.sessionIds.length) {
        throw new Error("OFFICIAL_B3_FINALIZATION_COUNT");
      }
    }

    return ownership;
  });

  // Verificar después de que la transacción
  // de escritura haya terminado correctamente.

  await observe(async (client) => {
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
        WHERE id = $1::uuid
        `,

      [userId, disabledHash],
    );

    const sessions = await client.query<VerifiedSession>(
      `
        SELECT
          id,
          user_id AS "userId",
          user_agent AS "userAgent",
          revoked_at IS NOT NULL AS revoked
        FROM sessions
        WHERE user_id = $1::uuid
        ORDER BY id
        `,

      [userId],
    );

    const user = users.rows[0] ?? null;

    if (users.rows.length !== (changed.userPresent ? 1 : 0)) {
      throw new Error("OFFICIAL_B3_CREDENTIAL_VERIFICATION");
    }

    const ownership = assertDraftCredentialOwnership(
      reservedIdentity,
      user,
      sessions.rows,
    );

    if (
      ownership.userPresent !== changed.userPresent ||
      !sameIds(ownership.sessionIds, changed.sessionIds) ||
      (user !== null &&
        (user.status !== "DISABLED" ||
          user.disabled !== true ||
          user.hashMatches !== true)) ||
      sessions.rows.some((session) => session.revoked !== true)
    ) {
      throw new Error("OFFICIAL_B3_CREDENTIAL_VERIFICATION");
    }
  });

  return changed;
}
