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

vi.mock("./official-publish/database.js", () => ({
  checked: vi.fn(),
  observe: vi.fn(),
}));

import { checked, observe } from "./official-publish/database.js";

import {
  finalizePublicationAdministrator,
  finalizePublicationAcademicUsers,
} from "./official-publish/credential-finalization.js";

import type { PublicationRunMode } from "./official-publish/authorization.js";

import type {
  CredentialUser,
  CredentialSession,
} from "./official-publish/credential-ownership.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

const STUDENT_1 = "22222222-2222-4222-8222-222222222222";

const STUDENT_2 = "33333333-3333-4333-8333-333333333333";

const SESSION_1 = "44444444-4444-4444-8444-444444444444";

const SESSION_2 = "55555555-5555-4555-8555-555555555555";

const SESSION_3 = "66666666-6666-4666-8666-666666666666";

const HASH = "synthetic-disabled-hash";

const COUNT_ERROR = "OFFICIAL_PUBLICATION_FINALIZATION_COUNT";

const VERIFY_ERROR = "OFFICIAL_PUBLICATION_CREDENTIAL_VERIFICATION";

function adminIdentity(mode: PublicationRunMode = "C5") {
  return {
    mode,
    runId: RUN_ID,
    userId: ADMIN_ID,
  };
}

const academicIdentity = {
  runId: RUN_ID,
  administratorId: ADMIN_ID,
  studentIds: [STUDENT_1, STUDENT_2],
};

function admin(mode: PublicationRunMode = "C5"): CredentialUser {
  return {
    id: ADMIN_ID,

    email: "official-" + mode.toLowerCase() + "-" + RUN_ID + "@example.invalid",

    lastName: RUN_ID,
  };
}

function student(id: string): CredentialUser {
  return {
    id,

    email: "official-c5-" + RUN_ID + "-" + id + "@example.invalid",

    lastName: RUN_ID,
  };
}

function sessions(mode: PublicationRunMode = "C5"): CredentialSession[] {
  return [SESSION_1, SESSION_2, SESSION_3].map((id) => ({
    id,
    userId: ADMIN_ID,

    userAgent: "official-" + mode.toLowerCase() + ":" + RUN_ID,
  }));
}

function verifiedUser(user: CredentialUser) {
  return {
    ...user,
    status: "DISABLED",
    disabled: true,
    hashMatches: true,
  };
}

function verifiedSession(session: CredentialSession) {
  return {
    ...session,
    revoked: true,
  };
}

const tx = {
  $queryRaw: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),

  user: {
    findMany: vi.fn<() => Promise<CredentialUser[]>>(),

    updateMany: vi.fn<() => Promise<{ count: number }>>(),
  },

  session: {
    findMany: vi.fn<() => Promise<CredentialSession[]>>(),

    updateMany: vi.fn<() => Promise<{ count: number }>>(),
  },
};

const client = {
  query: vi.fn(),
};

function observation(users: object[], selectedSessions: object[]): void {
  client.query.mockReset();

  client.query
    .mockResolvedValueOnce({
      rows: users,
    })
    .mockResolvedValueOnce({
      rows: selectedSessions,
    });
}

function prepare(
  users: CredentialUser[],
  selectedSessions: CredentialSession[],
): void {
  tx.user.findMany.mockResolvedValue(users);

  tx.session.findMany.mockResolvedValue(selectedSessions);

  tx.user.updateMany.mockResolvedValue({
    count: users.length,
  });

  tx.session.updateMany.mockResolvedValue({
    count: selectedSessions.length,
  });

  observation(users.map(verifiedUser), selectedSessions.map(verifiedSession));
}

function expectNoWrites(): void {
  expect(tx.user.updateMany).not.toHaveBeenCalled();

  expect(tx.session.updateMany).not.toHaveBeenCalled();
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

  prepare([admin()], sessions().slice(0, 2));
});

describe("C3-C5 - Finalización administrativa", () => {
  it.each(["C3", "C4", "C5"] as const)(
    "desactiva y verifica al administrador de %s",
    async (mode) => {
      const selected = sessions(mode).slice(0, 2);

      prepare([admin(mode)], selected);

      const result = await finalizePublicationAdministrator(
        adminIdentity(mode),
      );

      expect(result).toEqual({
        userPresent: true,
        sessionIds: [SESSION_1, SESSION_2],
      });

      expect(checked).toHaveBeenCalledTimes(1);
      expect(observe).toHaveBeenCalledTimes(1);

      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);

      for (const call of tx.$queryRaw.mock.calls) {
        expect(String(call[0])).toContain("FOR UPDATE");

        expect(call[1]).toBe(ADMIN_ID);
      }

      expect(tx.$queryRaw.mock.invocationCallOrder[1]!).toBeLessThan(
        tx.user.findMany.mock.invocationCallOrder[0]!,
      );

      expect(tx.session.findMany.mock.invocationCallOrder[0]!).toBeLessThan(
        tx.user.updateMany.mock.invocationCallOrder[0]!,
      );

      expect(tx.user.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: {
            in: [ADMIN_ID],
          },
        },

        data: {
          status: "DISABLED",
          disabledAt: expect.any(Date),
          passwordHash: HASH,
        },
      });

      expect(tx.session.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: {
          userId: ADMIN_ID,

          id: {
            in: [SESSION_1, SESSION_2],
          },

          userAgent: "official-" + mode.toLowerCase() + ":" + RUN_ID,
        },

        data: {
          revokedAt: expect.any(Date),
        },
      });

      expect(JSON.stringify(result)).not.toContain(HASH);
    },
  );

  it.each([0, 1, 3])(
    "finaliza las sesiones propias cuando existen %i",
    async (count) => {
      const selected = sessions().slice(0, count);

      prepare([admin()], selected);

      await expect(
        finalizePublicationAdministrator(adminIdentity()),
      ).resolves.toEqual({
        userPresent: true,
        sessionIds: selected.map((session) => session.id),
      });

      expect(tx.session.updateMany).toHaveBeenCalledTimes(count === 0 ? 0 : 1);
    },
  );

  it("reconoce una preparación revertida sin escrituras", async () => {
    prepare([], []);

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).resolves.toEqual({
      userPresent: false,
      sessionIds: [],
    });

    expectNoWrites();

    expect(observe).toHaveBeenCalledTimes(1);
  });

  it("rechaza administrador ajeno", async () => {
    prepare([admin("C3")], sessions().slice(0, 2));

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");

    expectNoWrites();
    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza sesiones de otro modo antes de escribir", async () => {
    prepare([admin()], sessions("C4").slice(0, 2));

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");

    expectNoWrites();
    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza un conteo incorrecto de usuarios modificados", async () => {
    tx.user.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow(COUNT_ERROR);

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza un conteo incorrecto de sesiones revocadas", async () => {
    tx.session.updateMany.mockResolvedValue({
      count: 1,
    });

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow(COUNT_ERROR);

    expect(observe).not.toHaveBeenCalled();
  });

  it.each([{ status: "ACTIVE" }, { disabled: false }, { hashMatches: false }])(
    "rechaza un estado administrativo no verificado: %j",
    async (changes) => {
      observation(
        [
          {
            ...verifiedUser(admin()),
            ...changes,
          },
        ],
        sessions().slice(0, 2).map(verifiedSession),
      );

      await expect(
        finalizePublicationAdministrator(adminIdentity()),
      ).rejects.toThrow(VERIFY_ERROR);
    },
  );

  it("rechaza una sesión que permanece activa", async () => {
    const selected = sessions().slice(0, 2).map(verifiedSession);

    selected[0]!.revoked = false;

    observation([verifiedUser(admin())], selected);

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow(VERIFY_ERROR);
  });

  it("rechaza sesiones adicionales posteriores a la transacción", async () => {
    observation([verifiedUser(admin())], sessions().map(verifiedSession));

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow(VERIFY_ERROR);
  });

  it("rechaza la desaparición del administrador", async () => {
    observation([], []);

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow(VERIFY_ERROR);
  });

  it("no reintenta una transacción fallida", async () => {
    vi.mocked(checked).mockRejectedValueOnce(
      new Error("TEST_TRANSACTION_FAILED"),
    );

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow("TEST_TRANSACTION_FAILED");

    expect(checked).toHaveBeenCalledTimes(1);
    expect(observe).not.toHaveBeenCalled();
  });

  it("no certifica un resultado si falla la observación", async () => {
    vi.mocked(observe).mockRejectedValueOnce(
      new Error("TEST_OBSERVATION_FAILED"),
    );

    await expect(
      finalizePublicationAdministrator(adminIdentity()),
    ).rejects.toThrow("TEST_OBSERVATION_FAILED");

    expect(checked).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledTimes(1);
  });
});

describe("C5 - Finalización académica", () => {
  it.each([0, 1, 2])(
    "finaliza únicamente los %i estudiantes propios existentes",
    async (count) => {
      const ids = [STUDENT_1, STUDENT_2].slice(0, count);

      prepare(ids.map(student), []);

      const result = await finalizePublicationAcademicUsers(academicIdentity);

      expect(result).toEqual({
        presentUserIds: ids,
      });

      expect(tx.$queryRaw).toHaveBeenCalledTimes(4);

      expect(tx.$queryRaw.mock.calls.map((call) => call[1])).toEqual([
        STUDENT_1,
        STUDENT_2,
        STUDENT_1,
        STUDENT_2,
      ]);

      for (const call of tx.$queryRaw.mock.calls) {
        expect(String(call[0])).toContain("FOR UPDATE");
      }

      expect(tx.$queryRaw.mock.invocationCallOrder[3]!).toBeLessThan(
        tx.user.findMany.mock.invocationCallOrder[0]!,
      );

      expect(tx.user.updateMany).toHaveBeenCalledTimes(count === 0 ? 0 : 1);

      if (count !== 0) {
        expect(tx.user.updateMany).toHaveBeenCalledWith({
          where: {
            id: {
              in: ids,
            },
          },

          data: {
            status: "DISABLED",
            disabledAt: expect.any(Date),
            passwordHash: HASH,
          },
        });
      }

      expect(tx.session.updateMany).not.toHaveBeenCalled();

      expect(observe).toHaveBeenCalledTimes(1);
    },
  );

  it("rechaza el plan si incluye al administrador", async () => {
    await expect(
      finalizePublicationAcademicUsers({
        ...academicIdentity,

        studentIds: [STUDENT_1, ADMIN_ID],
      }),
    ).rejects.toThrow("OFFICIAL_C5_ACADEMIC_PLAN_INVALID");

    expect(checked).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("rechaza estudiantes cuya propiedad no coincide", async () => {
    prepare(
      [
        student(STUDENT_1),

        {
          ...student(STUDENT_2),
          email: "foreign@example.invalid",
        },
      ],
      [],
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow("OFFICIAL_C5_ACADEMIC_OWNERSHIP");

    expectNoWrites();
    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza sesiones académicas inesperadas antes de escribir", async () => {
    prepare(
      [student(STUDENT_1), student(STUDENT_2)],

      [
        {
          id: SESSION_1,
          userId: STUDENT_1,
          userAgent: null,
        },
      ],
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow("OFFICIAL_C5_UNEXPECTED_STUDENT_SESSION");

    expectNoWrites();
    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza un conteo incorrecto de estudiantes desactivados", async () => {
    prepare([student(STUDENT_1), student(STUDENT_2)], []);

    tx.user.updateMany.mockResolvedValue({
      count: 1,
    });

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow(COUNT_ERROR);

    expect(observe).not.toHaveBeenCalled();
  });

  it("rechaza un hash académico no verificado", async () => {
    const users = [student(STUDENT_1), student(STUDENT_2)];

    prepare(users, []);

    observation(
      [
        verifiedUser(users[0]!),

        {
          ...verifiedUser(users[1]!),
          hashMatches: false,
        },
      ],
      [],
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow(VERIFY_ERROR);
  });

  it("detecta una sesión académica posterior a la transacción", async () => {
    const users = [student(STUDENT_1), student(STUDENT_2)];

    prepare(users, []);

    observation(
      users.map(verifiedUser),

      [
        {
          id: SESSION_1,
          userId: STUDENT_1,
          userAgent: null,
          revoked: false,
        },
      ],
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow("OFFICIAL_C5_UNEXPECTED_STUDENT_SESSION");
  });

  it("rechaza la desaparición de un estudiante desactivado", async () => {
    const users = [student(STUDENT_1), student(STUDENT_2)];

    prepare(users, []);

    observation([verifiedUser(users[0]!)], []);

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow(VERIFY_ERROR);
  });

  it("no reintenta una transacción académica fallida", async () => {
    vi.mocked(checked).mockRejectedValueOnce(
      new Error("TEST_TRANSACTION_FAILED"),
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow("TEST_TRANSACTION_FAILED");

    expect(checked).toHaveBeenCalledTimes(1);
    expect(observe).not.toHaveBeenCalled();
  });

  it("no certifica estudiantes si falla la observación independiente", async () => {
    prepare([student(STUDENT_1), student(STUDENT_2)], []);

    vi.mocked(observe).mockRejectedValueOnce(
      new Error("TEST_OBSERVATION_FAILED"),
    );

    await expect(
      finalizePublicationAcademicUsers(academicIdentity),
    ).rejects.toThrow("TEST_OBSERVATION_FAILED");

    expect(checked).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledTimes(1);
  });
});
