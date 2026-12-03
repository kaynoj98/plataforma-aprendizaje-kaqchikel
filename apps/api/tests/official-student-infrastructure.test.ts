import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyWritePrivileges: vi.fn(),
}));

vi.mock("../tests/official-draft/authorization.js", () => ({
  verifyWritePrivileges: mocks.verifyWritePrivileges,
}));

// D2.6: defensa adicional contra conexiones reales.

const connectionGuard = vi.hoisted(() => ({
  attempts: 0,
}));

vi.mock("pg", () => {
  class ForbiddenConnection {
    constructor() {
      connectionGuard.attempts += 1;

      throw new Error(
        "TEST_ISOLATION_VIOLATION: " +
          "No se permite construir clientes PostgreSQL " +
          "en pruebas simuladas de infraestructura D1.",
      );
    }
  }

  return {
    Client: ForbiddenConnection,
    Pool: ForbiddenConnection,

    default: {
      Client: ForbiddenConnection,
      Pool: ForbiddenConnection,
    },
  };
});

vi.mock("@prisma/adapter-pg", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " + "El adaptador PostgreSQL no está permitido.",
  );
});

vi.mock("../src/lib/prisma.js", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " +
      "La infraestructura simulada no debe cargar Prisma.",
  );
});

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {},
}));

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

import {
  authorization,
  authorizeRun,
  preflight,
} from "./official-student/authorization.js";

const url =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

const runId = "11111111-1111-4111-8111-111111111111";

function makeEnv(changes: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",

    OFFICIAL_TEST_ENV: "disposable-development",

    OFFICIAL_TEST_DATABASE_URL: url,

    OFFICIAL_D1_RUN_ID: runId,

    OFFICIAL_D1_WRITE_AUTHORIZATION: authorization,

    ...changes,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.verifyWritePrivileges.mockResolvedValue(undefined);
});

describe("D1 - autorización de integración", () => {
  it("acepta configuración de ensayo autorizada", () => {
    expect(authorizeRun(makeEnv())).toEqual({
      url,
      runId,
    });
  });

  it.each([
    {
      OFFICIAL_D1_RUN_ID: undefined,
    },
    {
      OFFICIAL_D1_RUN_ID: "invalid",
    },
    {
      OFFICIAL_D1_RUN_ID: "11111111-1111-1111-8111-111111111111",
    },
    {
      OFFICIAL_D1_WRITE_AUTHORIZATION: undefined,
    },
    {
      OFFICIAL_D1_WRITE_AUTHORIZATION: "invalid",
    },
  ])("rechaza autorización D1 inválida", (changes) => {
    expect(() => authorizeRun(makeEnv(changes))).toThrow(
      "OFFICIAL_D1_NOT_AUTHORIZED",
    );
  });

  it.each([
    "OFFICIAL_B3_RUN_ID",
    "OFFICIAL_C3_RUN_ID",
    "OFFICIAL_C4_WRITE_AUTHORIZATION",
    "OFFICIAL_C5_RUN_ID",
    "OFFICIAL_C5_WRITE_AUTHORIZATION",
  ])("rechaza autorización simultánea %s", (key) => {
    expect(() =>
      authorizeRun(
        makeEnv({
          [key]: "conflicting",
        }),
      ),
    ).toThrow("OFFICIAL_D1_AMBIGUOUS_AUTHORIZATION");
  });

  it.each([
    {
      NODE_ENV: "production",
    },
    {
      OFFICIAL_TEST_ENV: undefined,
    },
    {
      OFFICIAL_TEST_DATABASE_URL: undefined,
    },
    {
      OFFICIAL_TEST_DATABASE_URL:
        "postgresql://mock:mock@localhost:5433/kaqchikel",
    },
    {
      OFFICIAL_TEST_DATABASE_URL: url.replace("localhost", "remote.invalid"),
    },
    {
      OFFICIAL_TEST_DATABASE_URL: url.replace(":5433", ":5432"),
    },
  ])("rechaza destino no autorizado", (changes) => {
    expect(() => authorizeRun(makeEnv(changes))).toThrow(
      "OFFICIAL_TEST_ISOLATION",
    );
  });

  it("preflight reutiliza los controles académicos", async () => {
    await expect(preflight(makeEnv())).resolves.toEqual({
      url,
      runId,
    });

    expect(mocks.verifyWritePrivileges).toHaveBeenCalledExactlyOnceWith(
      url,
      true,
    );
  });

  it("preflight no conecta si falta autorización", async () => {
    await expect(
      preflight(
        makeEnv({
          OFFICIAL_D1_RUN_ID: undefined,
        }),
      ),
    ).rejects.toThrow("OFFICIAL_D1_NOT_AUTHORIZED");

    expect(mocks.verifyWritePrivileges).not.toHaveBeenCalled();
  });

  it("preflight falla si los privilegios son incorrectos", async () => {
    mocks.verifyWritePrivileges.mockRejectedValue(
      new Error("OFFICIAL_B3_PRIVILEGES_FAILED_NO_GRANTS"),
    );

    await expect(preflight(makeEnv())).rejects.toThrow(
      "OFFICIAL_B3_PRIVILEGES_FAILED_NO_GRANTS",
    );
  });
});
