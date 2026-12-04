import argon2 from "argon2";

import { generateSecureToken } from "../../src/utils/token.js";

import { checked, observe } from "./database.js";

import type { Fixtures } from "./fixtures.js";

type UserOwner = {
  id: string;
  email: string;
  lastName: string;
};

type SessionOwner = {
  id: string;
  userId: string;
  userAgent: string | null;
};

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return (
    JSON.stringify([...first].sort()) === JSON.stringify([...second].sort())
  );
}

// ======================================================
// 1. VALIDAR PROPIEDAD DE CREDENCIALES
// ======================================================

export function assertCredentialOwnership(
  f: Fixtures,

  users: UserOwner[],

  sessions: SessionOwner[],
): void {
  ensure(
    new Set(users.map((u) => u.id)).size === users.length &&
      new Set(sessions.map((s) => s.id)).size === sessions.length,

    "D2_CREDENTIAL_DUPLICATES",
  );

  for (const user of users) {
    ensure(
      f.users.some(
        (reserved) => reserved.id === user.id && reserved.email === user.email,
      ) && user.lastName === f.runId,

      "D2_USER_OWNERSHIP",
    );
  }

  for (const session of sessions) {
    ensure(
      f.sessions.some(
        (reserved) =>
          reserved.id === session.id && reserved.userId === session.userId,
      ) &&
        users.some((user) => user.id === session.userId) &&
        session.userAgent === "official-d2:" + f.runId,

      "D2_SESSION_OWNERSHIP",
    );
  }
}

// ======================================================
// 2. FINALIZACION TRANSACCIONAL
// ======================================================

export async function finalize(f: Fixtures) {
  const userIds = f.users.map((user) => user.id);

  const sessionIds = f.sessions.map((session) => session.id);

  const disabledHash = await argon2.hash(
    generateSecureToken(),

    {
      type: argon2.argon2id,
    },
  );

  const changed = await checked(async (tx) => {
    // Bloquear exclusivamente las identidades
    // reservadas y sus sesiones.

    await tx.$queryRaw`
      SELECT id
      FROM public.users
      WHERE id = ANY(${userIds}::uuid[])
      ORDER BY id
      FOR UPDATE
    `;

    await tx.$queryRaw`
      SELECT id
      FROM public.sessions
      WHERE id = ANY(${sessionIds}::uuid[])
         OR user_id = ANY(${userIds}::uuid[])
      ORDER BY id
      FOR UPDATE
    `;

    const users = await tx.user.findMany({
      where: {
        id: {
          in: userIds,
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
        OR: [
          {
            id: {
              in: sessionIds,
            },
          },

          {
            userId: {
              in: userIds,
            },
          },
        ],
      },

      select: {
        id: true,
        userId: true,
        userAgent: true,
      },
    });

    // No modificar nada sin verificar propiedad.

    assertCredentialOwnership(f, users, sessions);

    const now = new Date();

    const userResult = await tx.user.updateMany({
      where: {
        id: {
          in: users.map((user) => user.id),
        },
      },

      data: {
        status: "DISABLED",

        disabledAt: now,

        passwordHash: disabledHash,
      },
    });

    const sessionResult = await tx.session.updateMany({
      where: {
        id: {
          in: sessions.map((session) => session.id),
        },
      },

      data: {
        revokedAt: now,
      },
    });

    ensure(
      userResult.count === users.length &&
        sessionResult.count === sessions.length,

      "D2_CREDENTIAL_FINALIZATION_COUNT",
    );

    return {
      userIds: users.map((u) => u.id),

      sessionIds: sessions.map((s) => s.id),
    };
  });

  // ====================================================
  // 3. VERIFICACION INDEPENDIENTE
  // ====================================================

  return observe(async (client) => {
    const users = await client.query<
      UserOwner & {
        disabled: boolean;
        hashMatches: boolean;
      }
    >(
      `
        SELECT
          id::text AS id,
          email,
          last_name AS "lastName",
          (
            status = 'DISABLED'
            AND disabled_at IS NOT NULL
          ) AS disabled,
          (
            password_hash = $2
          ) AS "hashMatches"
        FROM public.users
        WHERE id = ANY($1::uuid[])
      `,

      [userIds, disabledHash],
    );

    const sessions = await client.query<
      SessionOwner & {
        revoked: boolean;
      }
    >(
      `
        SELECT
          id::text AS id,
          user_id::text AS "userId",
          user_agent AS "userAgent",
          revoked_at IS NOT NULL AS revoked
        FROM public.sessions
        WHERE id = ANY($1::uuid[])
           OR user_id = ANY($2::uuid[])
      `,

      [sessionIds, userIds],
    );

    assertCredentialOwnership(f, users.rows, sessions.rows);

    ensure(
      sameIds(
        changed.userIds,

        users.rows.map((u) => u.id),
      ) &&
        sameIds(
          changed.sessionIds,

          sessions.rows.map((s) => s.id),
        ),

      "D2_CREDENTIAL_IDENTITIES_CHANGED",
    );

    ensure(
      users.rows.every(
        (user) => user.disabled === true && user.hashMatches === true,
      ) && sessions.rows.every((session) => session.revoked === true),

      "D2_CREDENTIAL_VERIFICATION_FAILED",
    );

    return {
      users: users.rows.length,

      sessions: sessions.rows.length,

      complete:
        sameIds(userIds, changed.userIds) &&
        sameIds(sessionIds, changed.sessionIds),
    };
  });
}
