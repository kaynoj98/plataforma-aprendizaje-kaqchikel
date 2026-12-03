import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/prisma.js", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Prisma no permitido.",
  );
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.",
  );
});

import {
  assertDraftCredentialOwnership,
  type DraftCredentialIdentity,
  type DraftCredentialUser,
  type DraftCredentialSession,
} from "./official-draft/credential-ownership.js";

const identity: DraftCredentialIdentity = {
  runId:
    "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",

  userId:
    "11111111-1111-4111-8111-111111111111",
};

const foreignId =
  "99999999-9999-4999-8999-999999999999";

const marker =
  "official-b3:" + identity.runId;

function makeUser(): DraftCredentialUser {
  return {
    id: identity.userId,

    email:
      "official-b3-" +
      identity.runId +
      "@example.invalid",

    lastName: identity.runId,
  };
}

function makeSessions(): DraftCredentialSession[] {
  return [
    {
      id:
        "22222222-2222-4222-8222-222222222222",

      userId: identity.userId,

      userAgent: marker,
    },

    {
      id:
        "33333333-3333-4333-8333-333333333333",

      userId: identity.userId,

      userAgent: marker,
    },
  ];
}

describe("B3 - Propiedad de credenciales sintéticas", () => {
  it("acepta al usuario reservado con dos sesiones propias", () => {
    const user = makeUser();
    const sessions = makeSessions();

    const result =
      assertDraftCredentialOwnership(
        identity,
        user,
        sessions,
      );

    expect(result).toEqual({
      userPresent: true,

      sessionIds: sessions.map(
        (session) => session.id,
      ),
    });
  });

  it("acepta al usuario propio sin sesiones", () => {
    expect(
      assertDraftCredentialOwnership(
        identity,
        makeUser(),
        [],
      ),
    ).toEqual({
      userPresent: true,
      sessionIds: [],
    });
  });

  it("acepta una preparación parcial con una sesión propia", () => {
    const sessions = makeSessions().slice(0, 1);

    expect(
      assertDraftCredentialOwnership(
        identity,
        makeUser(),
        sessions,
      ),
    ).toEqual({
      userPresent: true,
      sessionIds: [sessions[0]!.id],
    });
  });

  it("reconoce la ausencia total de credenciales", () => {
    expect(
      assertDraftCredentialOwnership(
        identity,
        null,
        [],
      ),
    ).toEqual({
      userPresent: false,
      sessionIds: [],
    });
  });

  const invalidUsers: {
    name: string;
    changes: Partial<DraftCredentialUser>;
  }[] = [
    {
      name: "identificador ajeno",

      changes: {
        id: foreignId,
      },
    },

    {
      name: "correo ajeno",

      changes: {
        email: "foreign@example.invalid",
      },
    },

    {
      name: "marcador de ejecución ajeno",

      changes: {
        lastName: foreignId,
      },
    },
  ];

  it.each(invalidUsers)(
    "rechaza un usuario con $name",
    ({ changes }) => {
      const user = {
        ...makeUser(),
        ...changes,
      };

      expect(() =>
        assertDraftCredentialOwnership(
          identity,
          user,
          makeSessions(),
        ),
      ).toThrow(
        "OFFICIAL_B3_USER_OWNERSHIP",
      );
    },
  );

  const invalidSessions: {
    name: string;
    changes: Partial<DraftCredentialSession>;
  }[] = [
    {
      name: "usuario ajeno",

      changes: {
        userId: foreignId,
      },
    },

    {
      name: "marcador ajeno",

      changes: {
        userAgent:
          "official-b3:" + foreignId,
      },
    },

    {
      name: "marcador inexistente",

      changes: {
        userAgent: null,
      },
    },

    {
      name: "UUID inválido",

      changes: {
        id: "invalid-session-id",
      },
    },
  ];

  it.each(invalidSessions)(
    "rechaza una sesión con $name",
    ({ changes }) => {
      const sessions = makeSessions();

      sessions[0] = {
        ...sessions[0]!,
        ...changes,
      };

      expect(() =>
        assertDraftCredentialOwnership(
          identity,
          makeUser(),
          sessions,
        ),
      ).toThrow(
        "OFFICIAL_B3_SESSION_OWNERSHIP",
      );
    },
  );

  it("rechaza identificadores de sesiones duplicados", () => {
    const sessions = makeSessions();

    sessions[1] = {
      ...sessions[1]!,
      id: sessions[0]!.id,
    };

    expect(() =>
      assertDraftCredentialOwnership(
        identity,
        makeUser(),
        sessions,
      ),
    ).toThrow(
      "OFFICIAL_B3_SESSION_OWNERSHIP",
    );
  });

  it("rechaza sesiones encontradas sin el usuario reservado", () => {
    expect(() =>
      assertDraftCredentialOwnership(
        identity,
        null,
        makeSessions(),
      ),
    ).toThrow(
      "OFFICIAL_B3_SESSION_OWNERSHIP",
    );
  });
});