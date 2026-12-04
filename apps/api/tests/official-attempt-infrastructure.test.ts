import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { makePlan } from "./official-draft/plan.js";
import { cases, makeFixtures } from "./official-attempt/fixtures.js";
import type { Prisma } from "../src/generated/prisma/client.js";
import type { Journal } from "./official-draft/plan.js";
import { prepare } from "./official-attempt/prepare.js";
import type { Client } from "pg";
import {
  assertCredentialOwnership,
  finalize,
} from "./official-attempt/finalization.js";

const mocks = vi.hoisted(() => ({
  verifyWritePrivileges: vi.fn(),
}));

const database = vi.hoisted(() => ({
  checked: vi.fn(),
  observe: vi.fn(),
}));

vi.mock("./official-attempt/database.js", () => ({
  checked: database.checked,
  observe: database.observe,
}));

vi.mock("pg", () => ({
  Client: class {
    constructor() {
      throw new Error("TEST_ISOLATION_VIOLATION");
    }
  },
}));

vi.mock("./official-draft/authorization.js", () => ({
  verifyWritePrivileges: mocks.verifyWritePrivileges,
}));

import {
  authorization,
  authorizeRun,
  preflight,
} from "./official-attempt/authorization.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const TEST_URL =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

function validEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",

    OFFICIAL_TEST_ENV: "disposable-development",

    OFFICIAL_TEST_DATABASE_URL: TEST_URL,

    OFFICIAL_D2_RUN_ID: RUN_ID,

    OFFICIAL_D2_WRITE_AUTHORIZATION: authorization,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.verifyWritePrivileges.mockResolvedValue(undefined);
});

describe("D2 - Autorización de integración", () => {
  it("acepta exclusivamente el entorno de ensayo autorizado", () => {
    expect(authorizeRun(validEnvironment())).toEqual({
      url: TEST_URL,
      runId: RUN_ID,
    });
  });

  it.each([
    {
      name: "autorización ausente",

      patch: {
        OFFICIAL_D2_WRITE_AUTHORIZATION: undefined,
      },
    },

    {
      name: "autorización incorrecta",

      patch: {
        OFFICIAL_D2_WRITE_AUTHORIZATION: "UNAUTHORIZED",
      },
    },

    {
      name: "identificador ausente",

      patch: {
        OFFICIAL_D2_RUN_ID: undefined,
      },
    },

    {
      name: "identificador inválido",

      patch: {
        OFFICIAL_D2_RUN_ID: "invalid-id",
      },
    },

    {
      name: "autorización simultánea D1",

      patch: {
        OFFICIAL_D1_WRITE_AUTHORIZATION: "D1_STUDENT_READ_RETAIN_SYNTHETIC",
      },
    },

    {
      name: "modo de producción",

      patch: {
        NODE_ENV: "production",
      },
    },

    {
      name: "entorno no autorizado",

      patch: {
        OFFICIAL_TEST_ENV: "production",
      },
    },

    {
      name: "base de datos incorrecta",

      patch: {
        OFFICIAL_TEST_DATABASE_URL: TEST_URL.replace(
          "/kaqchikel_ensayo_20261119_72a1b2c3",
          "/kaqchikel",
        ),
      },
    },
  ])(
    "rechaza $name antes de comprobar privilegios",

    async ({ patch }) => {
      await expect(
        preflight({
          ...validEnvironment(),
          ...patch,
        }),
      ).rejects.toThrow();

      expect(mocks.verifyWritePrivileges).not.toHaveBeenCalled();
    },
  );

  it("reutiliza la comprobación de privilegios académicos", async () => {
    await expect(preflight(validEnvironment())).resolves.toEqual({
      url: TEST_URL,
      runId: RUN_ID,
    });

    expect(mocks.verifyWritePrivileges).toHaveBeenCalledTimes(1);

    expect(mocks.verifyWritePrivileges).toHaveBeenCalledWith(TEST_URL, true);
  });

  it("sanitiza errores internos del preflight", async () => {
    mocks.verifyWritePrivileges.mockRejectedValueOnce(
      new Error("SYNTHETIC_PRIVATE_DATABASE_ERROR"),
    );

    await expect(preflight(validEnvironment())).rejects.toThrow(
      "OFFICIAL_D2_PREFLIGHT_FAILED",
    );

    expect(mocks.verifyWritePrivileges).toHaveBeenCalledTimes(1);
  });
});

describe("D2 - Planificación de fixtures", () => {
  it("reserva exactamente 39 registros iniciales", () => {
    const f = makeFixtures(makePlan(randomUUID()));

    expect(Object.values(f.owned).flat()).toHaveLength(39);

    expect(f.users).toHaveLength(3);

    expect(f.sessions).toHaveLength(2);

    expect(f.enrollments).toHaveLength(2);

    expect(f.assessments).toHaveLength(5);

    expect(f.assessments.map((a) => a.label)).toEqual(cases);
  });

  it("reserva identificadores únicos y ocho claves de inicio", () => {
    const f = makeFixtures(makePlan(randomUUID()));

    const requestIds = f.assessments.flatMap((a) => a.requestIds);

    expect(requestIds).toHaveLength(8);

    const ids = [...Object.values(f.owned).flat(), ...requestIds, f.runId];

    expect(new Set(ids).size).toBe(ids.length);

    for (const id of ids) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });

  it("mantiene independientes dos ejecuciones", () => {
    const a = makeFixtures(makePlan(randomUUID()));

    const b = makeFixtures(makePlan(randomUUID()));

    const firstIds = new Set([
      ...Object.values(a.owned).flat(),

      ...a.assessments.flatMap((item) => item.requestIds),
    ]);

    const secondIds = [
      ...Object.values(b.owned).flat(),

      ...b.assessments.flatMap((item) => item.requestIds),
    ];

    expect(secondIds.some((id) => firstIds.has(id))).toBe(false);
  });

  it("reserva sesiones e inscripciones independientes para ambos estudiantes", () => {
    const f = makeFixtures(makePlan(randomUUID()));

    const expected = [f.student.id, f.secondStudent.id];

    expect(f.sessions.map((s) => s.userId)).toEqual(expected);

    expect(f.enrollments.map((e) => e.userId)).toEqual(expected);

    expect(f.enrollments.every((e) => e.courseId === f.courseId)).toBe(true);
  });

  it("no reserva credenciales secretas ni intentos generados por producción", () => {
    const f = makeFixtures(makePlan(randomUUID()));

    expect(JSON.stringify(f)).not.toMatch(
      /password|tokenHash|cookie|postgresql:/i,
    );

    expect(f.owned).not.toHaveProperty("assessment_attempts");

    expect(f.owned).not.toHaveProperty("assessment_responses");

    expect(f.owned).not.toHaveProperty("assessment_submissions");
  });
});

describe("D2 - Preparación de fixtures", () => {
  function context() {
    const f = makeFixtures(makePlan(randomUUID()));

    const save = vi.fn();

    const onFixtureAttempt = vi.fn();

    const log = {
      state: {
        runId: f.runId,

        owned: structuredClone(f.owned),
      },

      save,
    } as unknown as Journal;

    return {
      f,
      log,
      save,
      onFixtureAttempt,
    };
  }

  function transaction() {
    const now = new Date("2026-12-03T18:00:00.000Z");

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),

      user: {
        create: vi.fn(),
      },

      session: {
        create: vi.fn(),
      },

      course: {
        create: vi.fn(),
      },

      courseLevel: {
        create: vi.fn(),
      },

      courseUnit: {
        create: vi.fn(),
      },

      enrollment: {
        create: vi.fn(),
      },

      assessment: {
        create: vi.fn(),
        update: vi.fn(),
      },

      assessmentVersion: {
        create: vi.fn(),
        update: vi.fn(),
      },

      assessmentQuestion: {
        create: vi.fn(),
      },

      assessmentOption: {
        createMany: vi.fn().mockResolvedValue({
          count: 2,
        }),
      },
    };

    return { tx, now };
  }

  it("prepara los 39 registros y publica cinco evaluaciones dentro de una transacción", async () => {
    const { f, log, save, onFixtureAttempt } = context();

    const { tx, now } = transaction();

    database.checked.mockImplementationOnce(
      async (work: (client: Prisma.TransactionClient) => Promise<void>) => {
        await work(tx as unknown as Prisma.TransactionClient);
      },
    );

    const tokens = await prepare(f, log, onFixtureAttempt);
    expect(database.checked).toHaveBeenCalledTimes(1);
    expect(onFixtureAttempt).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledTimes(3);
    expect(tx.session.create).toHaveBeenCalledTimes(2);
    expect(tx.course.create).toHaveBeenCalledTimes(1);
    expect(tx.courseLevel.create).toHaveBeenCalledTimes(1);
    expect(tx.courseUnit.create).toHaveBeenCalledTimes(5);
    expect(tx.enrollment.create).toHaveBeenCalledTimes(2);
    expect(tx.assessment.create).toHaveBeenCalledTimes(5);
    expect(tx.assessmentVersion.create).toHaveBeenCalledTimes(5);
    expect(tx.assessmentQuestion.create).toHaveBeenCalledTimes(5);
    expect(tx.assessmentOption.createMany).toHaveBeenCalledTimes(5);
    expect(tx.assessmentVersion.update).toHaveBeenCalledTimes(5);
    expect(tx.assessment.update).toHaveBeenCalledTimes(5);
    expect(tokens.size).toBe(2);
    expect(tokens.has(f.student.id)).toBe(true);
    expect(tokens.has(f.secondStudent.id)).toBe(true);
    expect(tokens.has(f.administrator.id)).toBe(false);

    const expiry = f.assessments.find((a) => a.label === "expiration")!;

    expect(tx.assessmentVersion.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: expiry.versionId,

          closesAt: new Date(now.getTime() + 30000),
        }),
      }),
    );

    expect(save.mock.calls).toEqual([
      ["d2-before-fixtures"],
      ["d2-fixtures-committed"],
    ]);

    for (const token of tokens.values()) {
      expect(JSON.stringify(log)).not.toContain(token);
    }

    tokens.clear();
  });

  it("no inicia escrituras si falla el guardado previo del manifiesto", async () => {
    const { f, log, save, onFixtureAttempt } = context();

    save.mockImplementationOnce(() => {
      throw new Error("SYNTHETIC_JOURNAL_FAILURE");
    });

    await expect(prepare(f, log, onFixtureAttempt)).rejects.toThrow(
      "SYNTHETIC_JOURNAL_FAILURE",
    );

    expect(database.checked).not.toHaveBeenCalled();

    expect(onFixtureAttempt).not.toHaveBeenCalled();
  });

  it("no certifica fixtures cuando falla la transacción", async () => {
    const { f, log, save, onFixtureAttempt } = context();

    database.checked.mockRejectedValueOnce(
      new Error("SYNTHETIC_TRANSACTION_FAILURE"),
    );

    await expect(prepare(f, log, onFixtureAttempt)).rejects.toThrow(
      "SYNTHETIC_TRANSACTION_FAILURE",
    );

    expect(database.checked).toHaveBeenCalledTimes(1);

    expect(onFixtureAttempt).toHaveBeenCalledTimes(1);

    expect(save.mock.calls).toEqual([["d2-before-fixtures"]]);
  });
});

describe("D2 - Finalización de credenciales", () => {
  function context() {
    const f = makeFixtures(makePlan(randomUUID()));

    const users = f.users.map((user) => ({
      id: user.id,

      email: user.email,

      lastName: f.runId,
    }));

    const sessions = f.sessions.map((session) => ({
      id: session.id,

      userId: session.userId,

      userAgent: "official-d2:" + f.runId,
    }));

    return {
      f,
      users,
      sessions,
    };
  }

  function transaction(c: ReturnType<typeof context>) {
    return {
      $queryRaw: vi.fn(),

      user: {
        findMany: vi.fn().mockResolvedValue(c.users),

        updateMany: vi.fn().mockResolvedValue({
          count: c.users.length,
        }),
      },

      session: {
        findMany: vi.fn().mockResolvedValue(c.sessions),

        updateMany: vi.fn().mockResolvedValue({
          count: c.sessions.length,
        }),
      },
    };
  }

  function mockTransaction(tx: ReturnType<typeof transaction>) {
    database.checked.mockImplementationOnce(
      async (work: (client: Prisma.TransactionClient) => Promise<unknown>) =>
        work(tx as unknown as Prisma.TransactionClient),
    );
  }

  function mockObservation(
    c: ReturnType<typeof context>,

    valid = true,
  ) {
    const client = {
      query: vi.fn(),
    };

    client.query
      .mockResolvedValueOnce({
        rows: c.users.map((user) => ({
          ...user,

          disabled: valid,

          hashMatches: true,
        })),
      })

      .mockResolvedValueOnce({
        rows: c.sessions.map((session) => ({
          ...session,

          revoked: true,
        })),
      });

    database.observe.mockImplementationOnce(
      async (work: (dbClient: Client) => Promise<unknown>) =>
        work(client as unknown as Client),
    );
  }

  it("desactiva tres usuarios y revoca dos sesiones propias", async () => {
    const c = context();

    const tx = transaction(c);

    mockTransaction(tx);

    mockObservation(c);

    await expect(finalize(c.f)).resolves.toEqual({
      users: 3,

      sessions: 2,

      complete: true,
    });

    expect(tx.user.updateMany).toHaveBeenCalledTimes(1);

    expect(tx.session.updateMany).toHaveBeenCalledTimes(1);

    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: {
            in: c.users.map((u) => u.id),
          },
        },

        data: expect.objectContaining({
          status: "DISABLED",

          passwordHash: expect.stringMatching(/^\$argon2id\$/),
        }),
      }),
    );

    expect(tx.session.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: {
            in: c.sessions.map((s) => s.id),
          },
        },
      }),
    );

    expect(database.observe).toHaveBeenCalledTimes(1);
  });

  it("rechaza usuarios y sesiones ajenos antes de modificar credenciales", async () => {
    const c = context();

    expect(() =>
      assertCredentialOwnership(
        c.f,

        [
          ...c.users,

          {
            id: randomUUID(),

            email: "foreign@example.invalid",

            lastName: c.f.runId,
          },
        ],

        c.sessions,
      ),
    ).toThrow("D2_USER_OWNERSHIP");

    const tx = transaction(c);

    tx.session.findMany.mockResolvedValueOnce([
      ...c.sessions,

      {
        id: randomUUID(),

        userId: c.f.student.id,

        userAgent: "official-d2:" + c.f.runId,
      },
    ]);

    mockTransaction(tx);

    await expect(finalize(c.f)).rejects.toThrow("D2_SESSION_OWNERSHIP");

    expect(tx.user.updateMany).not.toHaveBeenCalled();

    expect(tx.session.updateMany).not.toHaveBeenCalled();

    expect(database.observe).not.toHaveBeenCalled();
  });

  it("no certifica una finalización sin todos los registros reservados", async () => {
    const c = context();

    const partial = {
      ...c,

      users: [],

      sessions: [],
    };

    const tx = transaction(partial);

    mockTransaction(tx);

    mockObservation(partial);

    await expect(finalize(c.f)).resolves.toEqual({
      users: 0,

      sessions: 0,

      complete: false,
    });
  });

  it("rechaza la evidencia si la observación independiente no confirma la desactivación", async () => {
    const c = context();

    const tx = transaction(c);

    mockTransaction(tx);

    mockObservation(c, false);

    await expect(finalize(c.f)).rejects.toThrow(
      "D2_CREDENTIAL_VERIFICATION_FAILED",
    );

    expect(database.checked).toHaveBeenCalledTimes(1);

    expect(database.observe).toHaveBeenCalledTimes(1);
  });
});
