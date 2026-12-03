import type { Client } from "pg";

import type { Prisma } from "../src/generated/prisma/client.js";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/prisma.js", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: Prisma no permitido.");
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.");
});

vi.mock("argon2", () => ({
  default: {
    argon2id: 2,

    hash: async () => "synthetic-disabled-hash",
  },
}));

vi.mock("./official-draft/database.js", () => ({
  checked: vi.fn(),
  observe: vi.fn(),
}));

import { checked, observe } from "./official-draft/database.js";

import { finalizeDraftCredentials } from "./official-draft/credential-finalization.js";

import type {
  DraftCredentialIdentity,
  DraftCredentialUser,
  DraftCredentialSession,
} from "./official-draft/credential-ownership.js";

const identity: DraftCredentialIdentity = {
  runId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",

  userId: "11111111-1111-4111-8111-111111111111",
};

const marker = "official-b3:" + identity.runId;

const foreignId = "99999999-9999-4999-8999-999999999999";

const disabledHash = "synthetic-disabled-hash";

function makeUser(): DraftCredentialUser {
  return {
    id: identity.userId,

    email: "official-b3-" + identity.runId + "@example.invalid",

    lastName: identity.runId,
  };
}

function makeSessions(): DraftCredentialSession[] {
  return [
    {
      id: "22222222-2222-4222-8222-222222222222",
      userId: identity.userId,
      userAgent: marker,
    },

    {
      id: "33333333-3333-4333-8333-333333333333",
      userId: identity.userId,
      userAgent: marker,
    },
  ];
}

const tx = {
  $queryRaw: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),

  user: {
    findUnique: vi.fn<() => Promise<DraftCredentialUser | null>>(),

    updateMany: vi.fn<() => Promise<{ count: number }>>(),
  },

  session: {
    findMany: vi.fn<() => Promise<DraftCredentialSession[]>>(),

    updateMany: vi.fn<() => Promise<{ count: number }>>(),
  },
};

const client = {
  query: vi.fn(),
};

function verifiedUser() {
  return {
    ...makeUser(),

    status: "DISABLED",

    disabled: true,

    hashMatches: true,
  };
}

function verifiedSessions(sessions = makeSessions()) {
  return sessions.map((session) => ({
    ...session,

    revoked: true,
  }));
}

function prepare(
  user: DraftCredentialUser | null = makeUser(),

  sessions: DraftCredentialSession[] = makeSessions(),
): void {
  tx.user.findUnique.mockResolvedValue(user);

  tx.session.findMany.mockResolvedValue(sessions);

  tx.user.updateMany.mockResolvedValue({
    count: user ? 1 : 0,
  });

  tx.session.updateMany.mockResolvedValue({
    count: sessions.length,
  });

  client.query.mockReset();

  client.query
    .mockResolvedValueOnce({
      rows: user ? [verifiedUser()] : [],
    })
    .mockResolvedValueOnce({
      rows: verifiedSessions(sessions),
    });
}

beforeEach(() => {
  vi.resetAllMocks();

  tx.$queryRaw.mockResolvedValue([]);

  vi.mocked(checked).mockImplementation(async (action) =>
    action(tx as unknown as Prisma.TransactionClient),
  );

  vi.mocked(observe).mockImplementation(async (action) =>
    action(client as unknown as Client),
  );

  prepare();
});

describe("B3 - Finalización transaccional de credenciales", () => {
  it("bloquea las filas, verifica propiedad, desactiva y comprueba el resultado", async () => {
    const result = await finalizeDraftCredentials(identity);

    expect(result).toEqual({
      userPresent: true,

      sessionIds: makeSessions().map((session) => session.id),
    });

    expect(checked).toHaveBeenCalledTimes(1);

    expect(observe).toHaveBeenCalledTimes(1);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);

    expect(String(tx.$queryRaw.mock.calls[0]?.[0])).toContain("FOR UPDATE");

    expect(String(tx.$queryRaw.mock.calls[1]?.[0])).toContain("FOR UPDATE");

    expect(tx.$queryRaw.mock.invocationCallOrder[1]!).toBeLessThan(
      tx.user.findUnique.mock.invocationCallOrder[0]!,
    );

    expect(tx.session.findMany.mock.invocationCallOrder[0]!).toBeLessThan(
      tx.user.updateMany.mock.invocationCallOrder[0]!,
    );

    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: identity.userId,
      },

      data: {
        status: "DISABLED",
        disabledAt: expect.any(Date),
        passwordHash: disabledHash,
      },
    });

    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: {
        userId: identity.userId,

        id: {
          in: makeSessions().map((session) => session.id),
        },

        userAgent: marker,
      },

      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(JSON.stringify(result)).not.toContain(disabledHash);
  });

  it.each([0, 1, 3])(
    "finaliza únicamente las sesiones propias cuando existen %i",
    async (count) => {
      const sessions = makeSessions();

      if (count === 3) {
        sessions.push({
          id: "44444444-4444-4444-8444-444444444444",
          userId: identity.userId,
          userAgent: marker,
        });
      }

      const selected = sessions.slice(0, count);

      prepare(makeUser(), selected);

      const result = await finalizeDraftCredentials(identity);

      expect(result).toEqual({
        userPresent: true,

        sessionIds: selected.map((session) => session.id),
      });

      expect(tx.user.updateMany).toHaveBeenCalledTimes(1);

      expect(tx.session.updateMany).toHaveBeenCalledTimes(count === 0 ? 0 : 1);
    },
  );

  it("no realiza escrituras cuando la preparación fue revertida", async () => {
    prepare(null, []);

    await expect(finalizeDraftCredentials(identity)).resolves.toEqual({
      userPresent: false,
      sessionIds: [],
    });

    expect(tx.user.updateMany).not.toHaveBeenCalled();

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(observe).toHaveBeenCalledTimes(1);
  });

  it("rechaza al usuario ajeno antes de escribir", async () => {
    prepare({
      ...makeUser(),

      email: "foreign@example.invalid",
    });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_USER_OWNERSHIP",
    );

    expect(tx.user.updateMany).not.toHaveBeenCalled();

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza sesiones ajenas antes de modificar al usuario", async () => {
    const sessions = makeSessions();

    sessions[0] = {
      ...sessions[0]!,
      userId: foreignId,
    };

    prepare(makeUser(), sessions);

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_SESSION_OWNERSHIP",
    );

    expect(tx.user.updateMany).not.toHaveBeenCalled();

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza una cantidad incorrecta de usuarios modificados", async () => {
    tx.user.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_FINALIZATION_COUNT",
    );

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza una cantidad incorrecta de sesiones revocadas", async () => {
    tx.session.updateMany.mockResolvedValue({
      count: 1,
    });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_FINALIZATION_COUNT",
    );

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza una verificación con el hash incorrecto", async () => {
    client.query.mockReset();

    client.query
      .mockResolvedValueOnce({
        rows: [
          {
            ...verifiedUser(),
            hashMatches: false,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: verifiedSessions(),
      });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_CREDENTIAL_VERIFICATION",
    );
  });

  it("rechaza sesiones que permanecen activas", async () => {
    client.query.mockReset();

    const sessions = verifiedSessions();

    sessions[0] = {
      ...sessions[0]!,
      revoked: false,
    };

    client.query
      .mockResolvedValueOnce({
        rows: [verifiedUser()],
      })
      .mockResolvedValueOnce({
        rows: sessions,
      });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_CREDENTIAL_VERIFICATION",
    );
  });

  it("rechaza sesiones adicionales aparecidas después de la transacción", async () => {
    const sessions = verifiedSessions();

    sessions.push({
      id: "44444444-4444-4444-8444-444444444444",
      userId: identity.userId,
      userAgent: marker,
      revoked: true,
    });

    client.query.mockReset();

    client.query
      .mockResolvedValueOnce({
        rows: [verifiedUser()],
      })
      .mockResolvedValueOnce({
        rows: sessions,
      });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_CREDENTIAL_VERIFICATION",
    );
  });

  it("rechaza la desaparición del usuario después de modificarlo", async () => {
    client.query.mockReset();

    client.query
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "OFFICIAL_B3_CREDENTIAL_VERIFICATION",
    );
  });

  it("no intenta verificar ni reintentar una transacción fallida", async () => {
    vi.mocked(checked).mockRejectedValueOnce(
      new Error("TEST_TRANSACTION_FAILED"),
    );

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "TEST_TRANSACTION_FAILED",
    );

    expect(checked).toHaveBeenCalledTimes(1);

    expect(observe).not.toHaveBeenCalled();
  });

  it("no certifica la finalización si falla la observación independiente", async () => {
    vi.mocked(observe).mockRejectedValueOnce(
      new Error("TEST_OBSERVATION_FAILED"),
    );

    await expect(finalizeDraftCredentials(identity)).rejects.toThrow(
      "TEST_OBSERVATION_FAILED",
    );

    expect(checked).toHaveBeenCalledTimes(1);

    expect(observe).toHaveBeenCalledTimes(1);
  });
});
