import { afterEach, describe, expect, it, vi } from "vitest";

const pgMock = vi.hoisted(() => ({
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));

vi.mock("pg", () => ({
  Client: class {
    connect = pgMock.connect;
    query = pgMock.query;
    end = pgMock.end;
  },
}));

// D2.6: defensa adicional de infraestructura simulada.

const connectionGuard = vi.hoisted(() => ({
  attempts: 0,
}));

vi.mock("@prisma/adapter-pg", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " +
      "El adaptador PostgreSQL no está permitido " +
      "en pruebas simuladas de infraestructura.",
  );
});

vi.mock("../src/lib/prisma.js", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: " + "Esta suite no debe inicializar Prisma.",
  );
});

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

import {
  assertIdentity,
  readConfig,
  target,
  verifyDestination,
  type Identity,
} from "./official-support/isolation.js";

const url =
  "postgresql://" +
  target.role +
  ":synthetic-secret@localhost:5433/" +
  target.database;

const env = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: url,
};

const identity: Identity = {
  database: target.database,
  username: target.role,
  session_user: target.role,
  address: target.serverAddress,
  port: 5432,
  version: "180004",
  recovery: false,
  unsafe_role: false,
};

describe("official isolation without database access", () => {
  it("accepts only explicit trial configuration", () =>
    expect(readConfig(env)).toBe(url));
  it.each([
    {},
    { ...env, NODE_ENV: "production" },
    { ...env, OFFICIAL_TEST_ENV: undefined },
    { ...env, OFFICIAL_TEST_DATABASE_URL: undefined, DATABASE_URL: url },
    ...[
      url.replace(target.database, "kaqchikel"),
      url.replace("localhost", "127.0.0.1"),
      url.replace("5433", "5432"),
      url.replace(target.role, "kaqchikel_app"),
      url + "?host=remote",
      url + "#ignored",
      "invalid",
      url.replace(":synthetic-secret", ""),
    ].map((value) => ({ ...env, OFFICIAL_TEST_DATABASE_URL: value })),
  ])("rejects unsafe configuration without leaking its contents", (value) => {
    expect(() => readConfig(value)).toThrow("OFFICIAL_TEST_ISOLATION");
    try {
      readConfig(value);
    } catch (error) {
      expect(String(error)).not.toContain("synthetic-secret");
    }
  });
  it("accepts the approved server identity", () =>
    expect(() => assertIdentity(identity)).not.toThrow());
  it.each([
    { database: "kaqchikel" },
    { username: "postgres" },
    { session_user: "postgres" },
    { address: "172.19.0.4" },
    { port: 5433 },
    { version: "180003" },
    { recovery: true },
    { unsafe_role: true },
  ])("rejects each identity mismatch", (change) => {
    expect(() => assertIdentity({ ...identity, ...change })).toThrow(
      "OFFICIAL_TEST_ISOLATION",
    );
  });
  it("rejects missing identity", () =>
    expect(() => assertIdentity(undefined)).toThrow());
  it("rejects a direct preflight against the main database before connecting", async () => {
    pgMock.connect.mockClear();
    await expect(
      verifyDestination(url.replace(target.database, "kaqchikel")),
    ).rejects.toThrow("OFFICIAL_TEST_ISOLATION");
    expect(pgMock.connect).not.toHaveBeenCalled();
  });
  it("checks identity and migration with SELECT only", async () => {
    pgMock.connect.mockResolvedValue(undefined);
    pgMock.end.mockResolvedValue(undefined);
    pgMock.query
      .mockReset()
      .mockResolvedValueOnce({ rows: [identity] })
      .mockResolvedValueOnce({
        rows: [
          {
            checksum:
              "c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc",
          },
        ],
      });
    await verifyDestination(url);
    expect(pgMock.query).toHaveBeenCalledTimes(2);
    for (const [sql] of pgMock.query.mock.calls)
      expect(String(sql).trim()).toMatch(/^SELECT /);
    expect(pgMock.end).toHaveBeenCalled();
  });
  it("sanitizes connection failures and closes the connection", async () => {
    pgMock.connect.mockRejectedValueOnce(new Error(url));
    await expect(verifyDestination(url)).rejects.toThrow(
      /^OFFICIAL_TEST_ISOLATION:/,
    );
    expect(pgMock.end).toHaveBeenCalled();
  });
  it("rejects migration checksum mismatch", async () => {
    pgMock.connect.mockResolvedValue(undefined);
    pgMock.query
      .mockReset()
      .mockResolvedValueOnce({ rows: [identity] })
      .mockResolvedValueOnce({ rows: [{ checksum: "wrong" }] });
    await expect(verifyDestination(url)).rejects.toThrow(
      "OFFICIAL_TEST_ISOLATION",
    );
  });
  it("rejects a missing or unfinished migration", async () => {
    pgMock.query
      .mockReset()
      .mockResolvedValueOnce({ rows: [identity] })
      .mockResolvedValueOnce({ rows: [] });
    await expect(verifyDestination(url)).rejects.toThrow(
      "OFFICIAL_TEST_ISOLATION",
    );
  });
});
