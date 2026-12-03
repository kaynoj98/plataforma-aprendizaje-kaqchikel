import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";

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

vi.mock("./official-support/isolation.js", async (original) => ({
  ...(await original<typeof import("./official-support/isolation.js")>()),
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
  preflight,
} from "./official-draft/authorization.js";

import {
  makePlan,
  journal,
  assertDelta,
  sameInventory,
  isExpectedRollback,
} from "./official-draft/plan.js";

const env = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL:
    "postgresql://kaqchikel_ensayo_72a1b2c3:synthetic@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3",
  OFFICIAL_B3_WRITE_AUTHORIZATION: authorization,
  OFFICIAL_B3_RUN_ID: "11111111-1111-4111-8111-111111111111",
};

beforeEach(() => {
  vi.clearAllMocks();
  fake.verify.mockResolvedValue(undefined);
  fake.connect.mockResolvedValue(undefined);
  fake.end.mockResolvedValue(undefined);
  fake.query.mockResolvedValue({ rows: [{ allowed: true }] });
});

it.each([
  {},
  { ...env, OFFICIAL_B3_WRITE_AUTHORIZATION: undefined },
  {
    ...env,
    OFFICIAL_B3_WRITE_AUTHORIZATION: "A2.2_TEMPORARY_USERS_AND_SESSIONS",
  },
  { ...env, OFFICIAL_B3_RUN_ID: "../escape" },
  { ...env, NODE_ENV: "development" },
  { ...env, OFFICIAL_TEST_ENV: undefined },
  {
    ...env,
    OFFICIAL_TEST_DATABASE_URL: undefined,
    DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL,
  },
  {
    ...env,
    OFFICIAL_TEST_DATABASE_URL: env.OFFICIAL_TEST_DATABASE_URL.replace(
      "localhost",
      "127.0.0.1",
    ),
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
])("fails closed before opening connections", async (value) => {
  await expect(preflight(value)).rejects.toThrow();
  expect(fake.verify).not.toHaveBeenCalled();
  expect(fake.construct).not.toHaveBeenCalled();
});
it("uses only the official URL despite a different development URL", () => {
  expect(authorizeRun({ ...env, DATABASE_URL: "never-use" }).url).toBe(
    env.OFFICIAL_TEST_DATABASE_URL,
  );
});
it("checks identity/checksum first and permissions in read-only mode", async () => {
  await preflight(env);
  expect(
    fake.verify.mock.invocationCallOrder[0]! <
      fake.construct.mock.invocationCallOrder[0]!,
  ).toBe(true);
  expect(fake.construct.mock.calls[0]?.[0].options).toContain(
    "default_transaction_read_only=on",
  );
  expect(fake.query.mock.calls[0]?.[0].trim()).toMatch(/^SELECT/);
  expect(fake.query.mock.calls[0]?.[0]).toContain("has_any_column_privilege");
  expect(fake.query.mock.calls[0]?.[0]).not.toMatch(
    /GRANT|DELETE FROM|TRUNCATE/,
  );
});
it("does not continue after a failed identity check", async () => {
  fake.verify.mockRejectedValueOnce(new Error("identity"));
  await expect(preflight(env)).rejects.toThrow("identity");
  expect(fake.construct).not.toHaveBeenCalled();
});
it("missing privileges stop without grants", async () => {
  fake.query.mockResolvedValueOnce({ rows: [{ allowed: false }] });
  await expect(preflight(env)).rejects.toThrow("NO_GRANTS");
  expect(fake.query).toHaveBeenCalledTimes(1);
});
it("sanitizes connection errors and closes the connection", async () => {
  fake.connect.mockRejectedValueOnce(new Error(env.OFFICIAL_TEST_DATABASE_URL));
  await expect(preflight(env)).rejects.toThrow(
    /^OFFICIAL_B3_PRIVILEGES_FAILED_NO_GRANTS$/,
  );
  expect(fake.end).toHaveBeenCalled();
});
it("plans unique IDs and never includes credentials", () => {
  const plan = makePlan(env.OFFICIAL_B3_RUN_ID);
  expect(new Set(Object.values(plan)).size).toBe(5);
  expect(JSON.stringify(plan)).not.toMatch(/password|token|cookie|postgres/i);
});
it("reserves an exclusive journal and blocks another run until reconciliation", () => {
  const root = mkdtempSync(join(tmpdir(), "official-b1-unit-"));
  const plan = makePlan(env.OFFICIAL_B3_RUN_ID);
  journal(plan, root);
  expect(() =>
    journal(makePlan("22222222-2222-4222-8222-222222222222"), root),
  ).toThrow();
  expect(() => journal(plan, root)).toThrow();
  const saved = readFileSync(join(root, plan.runId, "manifest.json"), "utf8");
  expect(saved).not.toMatch(/password|token|cookie|postgres/i);
});
it("completed runs retain their journal and cannot be repeated", () => {
  const root = mkdtempSync(join(tmpdir(), "official-b1-unit-"));
  const plan = makePlan(env.OFFICIAL_B3_RUN_ID);
  const log = journal(plan, root);
  log.save("retained-and-verified");
  expect(() => journal(plan, root)).toThrow();
});
it("counts only exact authorized deltas, and detects historical modifications separately", () => {
  const before = {
    users: { count: 3, hash: "old" },
    assessments: { count: 5, hash: "old" },
  };
  const after = {
    users: { count: 4, hash: "new" },
    assessments: { count: 6, hash: "new" },
  };
  expect(() =>
    assertDelta(before, after, { users: ["u"], assessments: ["a"] }),
  ).not.toThrow();
  expect(() => assertDelta(before, after, { users: ["u"] })).toThrow();
  expect(
    sameInventory(before, { ...before, users: { count: 3, hash: "changed" } }),
  ).toBe(false);
});
it.each([
  { code: "42501", message: "assessment_versions_check" },
  { code: "23514", message: "other_check" },
  { code: "23514", message: "not_assessment_versions_check" },
  { message: "assessment_versions_check" },
])("does not accept unrelated SQL errors as a successful rollback", (error) => {
  expect(isExpectedRollback(error)).toBe(false);
});
it("recognizes adapter SQLSTATE plus the specific version CHECK", () => {
  expect(
    isExpectedRollback({
      cause: {
        originalCode: "23514",
        originalMessage:
          'violates check constraint "assessment_versions_check"',
      },
    }),
  ).toBe(true);
});

it("E3 - rechaza cerrar un manifiesto que contiene un fallo", () => {
  const root = mkdtempSync(join(tmpdir(), "kaqchikel-terminal-failure-"));

  try {
    const plan = makePlan("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");

    const log = journal(plan, root);

    log.state.failure = "SYNTHETIC_FAILURE";

    expect(() => log.save("retained-and-verified")).toThrow(
      "OFFICIAL_B3_TERMINAL_FAILURE_PRESENT",
    );

    expect(log.state.phase).not.toBe("retained-and-verified");

    expect(readFileSync(join(root, "active-run.lock"), "utf8")).toBe(
      plan.runId,
    );

    const persisted = JSON.parse(
      readFileSync(join(root, plan.runId, "manifest.json"), "utf8"),
    );

    expect(persisted.phase).not.toBe("retained-and-verified");
  } finally {
    rmSync(root, {
      recursive: true,
      force: true,
    });
  }
});

it("E3 - rechaza un manifiesto anterior con estado terminal contradictorio", () => {
  const root = mkdtempSync(join(tmpdir(), "kaqchikel-conflicting-manifest-"));

  try {
    const previousRun = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

    const nextRun = "11111111-1111-4111-8111-111111111111";

    const previousDirectory = join(root, previousRun);

    mkdirSync(previousDirectory);

    const previousFile = join(previousDirectory, "manifest.json");

    const original = JSON.stringify({
      runId: previousRun,
      phase: "retained-and-verified",
      phases: ["reserved", "retained-and-verified"],
      failure: "SYNTHETIC_FAILURE",
    });

    writeFileSync(previousFile, original, "utf8");

    expect(() => journal(makePlan(nextRun), root)).toThrow(
      "OFFICIAL_B3_RECONCILIATION_REQUIRED",
    );

    expect(existsSync(join(root, nextRun))).toBe(false);

    expect(existsSync(join(root, "active-run.lock"))).toBe(false);

    expect(readFileSync(previousFile, "utf8")).toBe(original);
  } finally {
    rmSync(root, {
      recursive: true,
      force: true,
    });
  }
});

it("E3 - respeta el bloqueo externo de reconciliación", () => {
  const parent = mkdtempSync(join(tmpdir(), "kaqchikel-closure-guard-"));

  const root = join(parent, "runs");

  const guard = root + ".closure-in-progress";

  try {
    mkdirSync(root);
    mkdirSync(guard);

    const plan = makePlan("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");

    expect(() => journal(plan, root)).toThrow(
      "OFFICIAL_B3_RECONCILIATION_REQUIRED",
    );

    expect(existsSync(guard)).toBe(true);

    expect(existsSync(join(root, plan.runId))).toBe(false);

    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
  } finally {
    rmSync(parent, {
      recursive: true,
      force: true,
    });
  }
});
