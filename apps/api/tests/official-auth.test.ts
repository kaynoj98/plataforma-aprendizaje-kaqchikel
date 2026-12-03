import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  verify: vi.fn(),
  construct: vi.fn(),
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));

vi.mock("pg", () => ({
  Client: class {
    constructor(config: unknown) {
      fake.construct(config);
    }
    connect = fake.connect;
    query = fake.query;
    end = fake.end;
  },
}));

vi.mock("./official-support/isolation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./official-support/isolation.js")>()),
  verifyDestination: fake.verify,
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
  authorization,
  authorizeRun,
  preflightAuth,
} from "./official-auth/authorization.js";

import {
  makePlan,
  manifestFor,
  requireExactIds,
  sameInventory,
} from "./official-auth/plan.js";

const env = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL:
    "postgresql://kaqchikel_ensayo_72a1b2c3:synthetic@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3",
  OFFICIAL_AUTH_WRITE_AUTHORIZATION: authorization,
  OFFICIAL_AUTH_RUN_ID: "11111111-1111-4111-8111-111111111111",
};

beforeEach(() => {
  vi.clearAllMocks();
  fake.verify.mockResolvedValue(undefined);
  fake.connect.mockResolvedValue(undefined);
  fake.end.mockResolvedValue(undefined);
  fake.query.mockResolvedValue({ rows: [{ allowed: true }] });
});

describe("authorization before any connection", () => {
  it.each([
    {},
    { ...env, OFFICIAL_AUTH_WRITE_AUTHORIZATION: undefined },
    { ...env, OFFICIAL_AUTH_WRITE_AUTHORIZATION: "true" },
    { ...env, OFFICIAL_AUTH_RUN_ID: "../../escape" },
    { ...env, OFFICIAL_AUTH_RUN_ID: undefined },
    { ...env, NODE_ENV: "production" },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: undefined,
      DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL,
    },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL.replace(
        "5433",
        "5432",
      ),
    },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL.replace(
        "localhost",
        "remote",
      ),
    },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL.replace(
        "kaqchikel_ensayo_20261119_72a1b2c3",
        "kaqchikel",
      ),
    },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL.replace(
        "kaqchikel_ensayo_72a1b2c3:",
        "postgres:",
      ),
    },
  ])("rejects absent or unsafe authorization/configuration", async (value) => {
    await expect(preflightAuth(value)).rejects.toThrow();
    expect(fake.verify).not.toHaveBeenCalled();
    expect(fake.construct).not.toHaveBeenCalled();
  });
  it("accepts only the exact authorized configuration", () => {
    expect(authorizeRun(env).runId).toBe(env.OFFICIAL_AUTH_RUN_ID);
  });
  it("runs original identity/checksum verification before checking permissions", async () => {
    await preflightAuth(env);
    expect(
      fake.verify.mock.invocationCallOrder[0]! <
        fake.construct.mock.invocationCallOrder[0]!,
    ).toBe(true);
    expect(fake.construct.mock.calls[0]?.[0].options).toContain(
      "default_transaction_read_only=on",
    );
    expect(fake.query.mock.calls[0]?.[0].trim()).toMatch(/^SELECT/);
    expect(fake.end).toHaveBeenCalled();
  });
  it("does not open another connection after identity mismatch", async () => {
    fake.verify.mockRejectedValueOnce(new Error("identity"));
    await expect(preflightAuth(env)).rejects.toThrow();
    expect(fake.construct).not.toHaveBeenCalled();
  });
  it("rejects missing privileges without attempting grants", async () => {
    fake.query.mockResolvedValueOnce({ rows: [{ allowed: false }] });
    await expect(preflightAuth(env)).rejects.toThrow("NO_GRANTS_ATTEMPTED");
    expect(fake.query).toHaveBeenCalledTimes(1);
  });
  it("sanitizes connection errors", async () => {
    fake.connect.mockRejectedValueOnce(
      new Error(env.OFFICIAL_TEST_DATABASE_URL),
    );
    await expect(preflightAuth(env)).rejects.toThrow(
      /^OFFICIAL_AUTH_PRIVILEGES_FAILED_NO_GRANTS_ATTEMPTED$/,
    );
    expect(fake.end).toHaveBeenCalled();
  });
});
describe("new fixture plan and exact cleanup constraints", () => {
  it("creates six distinct new users and five planned negative sessions", () => {
    const plan = makePlan(env.OFFICIAL_AUTH_RUN_ID);
    expect(new Set(plan.users.map((user) => user.id)).size).toBe(6);
    expect(plan.sessions).toHaveLength(5);
    expect(plan.users.find((user) => user.label === "teacher")).toMatchObject({
      role: "USER",
      profileType: "TEACHER",
    });
    expect(plan.users.map((user) => user.status)).toEqual([
      "ACTIVE",
      "ACTIVE",
      "ACTIVE",
      "PENDING",
      "BLOCKED",
      "DISABLED",
    ]);
    expect(
      plan.sessions.every((session) =>
        plan.users.some((user) => user.id === session.userId),
      ),
    ).toBe(true);
  });
  it("never serializes passwords, tokens or their hashes into the manifest", () => {
    const plan = makePlan(env.OFFICIAL_AUTH_RUN_ID);
    const serialized = JSON.stringify(manifestFor(plan));
    for (const user of plan.users)
      expect(serialized).not.toContain(user.password);
    for (const session of plan.sessions)
      expect(serialized).not.toContain(session.token);
    expect(serialized).not.toMatch(/password|tokenHash|token|DATABASE_URL/);
  });
  it("generates unrelated IDs and secrets per plan", () => {
    const a = makePlan(env.OFFICIAL_AUTH_RUN_ID),
      b = makePlan(env.OFFICIAL_AUTH_RUN_ID);
    expect(
      a.users.every(
        (user) =>
          !b.users.some(
            (other) => user.id === other.id || user.password === other.password,
          ),
      ),
    ).toBe(true);
  });
  it("accepts only the exact owned UUID set", () => {
    expect(() => requireExactIds(["b", "a"], ["a", "b"])).not.toThrow();
    expect(() => requireExactIds(["a", "b", "c"], ["a", "b"])).toThrow();
    expect(() => requireExactIds(["a"], ["a", "b"])).toThrow();
    expect(() => requireExactIds(["a", "a"], ["a", "b"])).toThrow();
  });
  it("detects changed historical counts or hashes", () => {
    const baseline = { users: { count: 5, hash: "a" } };
    expect(sameInventory(baseline, { users: { count: 5, hash: "a" } })).toBe(
      true,
    );
    expect(sameInventory(baseline, { users: { count: 6, hash: "a" } })).toBe(
      false,
    );
    expect(sameInventory(baseline, { users: { count: 5, hash: "b" } })).toBe(
      false,
    );
  });
});
