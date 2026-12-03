import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Prisma } from "../src/generated/prisma/client.js";
import type { Journal } from "./official-draft/plan.js";

const db = vi.hoisted(() => ({
  checked: vi.fn(),
  observe: vi.fn(),
  inventory: vi.fn(),
}));

vi.mock("./official-student/database.js", () => db);
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));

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

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

import { makePlan } from "./official-draft/plan.js";
import {
  makeFixtures,
  validateFixtures,
  counts,
} from "./official-student/fixtures.js";
import { prepare, waitUntilExpired } from "./official-student/prepare.js";
import {
  finalize,
  assertCredentialOwnership,
} from "./official-student/finalization.js";
import {
  instrumentReadTransaction,
  readProof,
} from "./official-student/read-proof.js";
import { target } from "./official-support/isolation.js";

const fixture = () => makeFixtures(makePlan(randomUUID()));
const journal = (f: ReturnType<typeof fixture>) =>
  ({
    state: { runId: f.runId, owned: f.owned, phases: [], diagnostics: [] },
    save: vi.fn(),
  }) as unknown as Journal;
beforeEach(() => {
  vi.resetAllMocks();
  readProof.verified = 0;
});

describe("D1 planning", () => {
  it("reserves 98 rows with independent identifiers and no secrets", () => {
    const a = fixture(),
      b = fixture();
    expect(Object.values(a.owned).flat()).toHaveLength(98);
    expect(
      Object.values(b.owned)
        .flat()
        .some((id) => Object.values(a.owned).flat().includes(id)),
    ).toBe(false);
    expect(JSON.stringify(a)).not.toMatch(
      /password|tokenHash|cookie|postgresql:/i,
    );
    expect(
      a.assessments.find((a) => a.label === "historical")!.versions,
    ).toHaveLength(2);
    expect(db.checked).not.toHaveBeenCalled();
  });
  it.each(Object.entries(counts))("reserves %s=%i", (table, count) =>
    expect(fixture().owned[table]).toHaveLength(count),
  );
  it.each([
    "duplicate",
    "course",
    "level",
    "unit",
    "enrollment",
    "version",
    "session",
    "missing",
    "ownership",
    "extra",
    "uuid",
  ])("rejects invalid %s", (change) => {
    const f = fixture();
    if (change === "duplicate") {
      f.sessions[0]!.id = f.users[0]!.id;
      f.owned.sessions![0] = f.users[0]!.id;
    }
    if (change === "course") f.levels[0]!.courseId = randomUUID();
    if (change === "level") f.units[0]!.levelId = randomUUID();
    if (change === "unit") f.assessments[0]!.unitId = randomUUID();
    if (change === "enrollment")
      f.attempts[0]!.enrollmentId = f.enrollments[3]!.id;
    if (change === "version")
      f.attempts[1]!.versionId = f.assessments[0]!.versions[0]!.id;
    if (change === "session") f.sessions[0]!.userId = randomUUID();
    if (change === "missing") f.assessments.pop();
    if (change === "ownership") f.owned.users![0] = randomUUID();
    if (change === "extra") f.owned.audit_logs = [];
    if (change === "uuid") {
      f.sessions[0]!.id = "bad" as (typeof f.sessions)[0]["id"];
      f.owned.sessions![0] = "bad";
    }
    expect(() => validateFixtures(f)).toThrow();
  });
});
describe("D1 real-clock waiting algorithm (simulated clock)", () => {
  it("waits for observed expiration with bounded polls", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ valid: true, expired: false, remaining: 333 })
      .mockResolvedValueOnce({ valid: true, expired: true, remaining: -1 });
    const sleep = vi.fn().mockResolvedValue(undefined);
    await waitUntilExpired(read, () => 0, sleep);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(250);
  });
  it.each([
    { valid: false, expired: true, remaining: -1 },
    { valid: true, expired: false, remaining: 20000 },
    { valid: true, expired: false, remaining: NaN },
  ])("rejects invalid evidence %#", async (row) => {
    await expect(waitUntilExpired(async () => row)).rejects.toThrow();
  });
  it("stops after 120 polls without writing dates", async () => {
    const read = vi
      .fn()
      .mockResolvedValue({ valid: true, expired: false, remaining: 1 });
    await expect(
      waitUntilExpired(
        read,
        () => 0,
        async () => undefined,
      ),
    ).rejects.toThrow("D1_EXPIRY_DEADLINE");
    expect(read).toHaveBeenCalledTimes(120);
    expect(db.checked).not.toHaveBeenCalled();
  });
});
function fakeTx() {
  const model = () => ({
    create: vi.fn().mockResolvedValue({}),
    createMany: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn(),
    findMany: vi.fn(),
  });
  return {
    user: model(),
    session: model(),
    course: model(),
    courseLevel: model(),
    courseUnit: model(),
    enrollment: model(),
    assessment: model(),
    assessmentVersion: model(),
    assessmentQuestion: model(),
    assessmentOption: model(),
    assessmentAttempt: model(),
    assessmentResponse: model(),
    assessmentSubmission: model(),
    assessmentItemResult: model(),
    assessmentGradeReview: model(),
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ now: new Date("2026-12-01T00:00:00Z") }]),
  };
}
describe("D1 fixture I/O with mocks", () => {
  it("hashes tokens, creates immutable history in order and never supplies attempt timestamps", async () => {
    const f = fixture(),
      log = journal(f),
      tx = fakeTx();
    db.checked.mockImplementation((work) => work(tx));
    db.observe.mockImplementation((work) =>
      work({
        query: vi.fn().mockResolvedValue({
          rows: [{ valid: true, expired: true, remaining: -1 }],
        }),
      }),
    );
    const tokens = await prepare(f, log);
    expect(tokens.size).toBe(10);
    expect(tx.session.create).toHaveBeenCalledTimes(10);
    expect(tx.assessmentVersion.create).toHaveBeenCalledTimes(12);
    expect(tx.assessmentAttempt.create).toHaveBeenCalledTimes(3);
    for (const call of tx.session.create.mock.calls) {
      expect(/^[0-9a-f]{64}$/.test(call[0].data.tokenHash)).toBe(true);
      expect([...tokens.values()].includes(call[0].data.tokenHash)).toBe(false);
    }
    for (const call of tx.assessmentAttempt.create.mock.calls) {
      expect(call[0].data).not.toHaveProperty("startedAt");
      expect(call[0].data).not.toHaveProperty("expiresAt");
    }
    expect(tx.assessmentAttempt.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: f.attempts[0]!.id },
      data: { state: "SUBMITTED", revision: 2 },
      select: { id: true },
    });
    for (const token of tokens.values())
      expect(JSON.stringify(log.state).includes(token)).toBe(false);
    tokens.clear();
  });
  it("does not claim commit after preparation failure", async () => {
    const f = fixture(),
      log = journal(f);
    db.checked.mockRejectedValue(new Error("synthetic"));
    await expect(prepare(f, log)).rejects.toThrow();
    expect(log.save).not.toHaveBeenCalledWith("d1-fixtures-committed");
    expect(db.observe).not.toHaveBeenCalled();
  });
  it.each(["email", "marker", "sessionId", "parent", "sessionMarker"])(
    "refuses foreign %s before cleanup",
    (change) => {
      const f = fixture(),
        users = f.users.map((u) => ({ ...u, lastName: f.runId }));
      const sessions = f.sessions.map((s) => ({
        ...s,
        userAgent: "official-d1:" + f.runId,
      }));
      if (change === "email") users[0]!.email = "foreign@example.invalid";
      if (change === "marker") users[0]!.lastName = "foreign";
      if (change === "sessionId") sessions[0]!.id = randomUUID();
      if (change === "parent") sessions[0]!.userId = users[1]!.id;
      if (change === "sessionMarker") sessions[0]!.userAgent = "foreign";
      expect(() => assertCredentialOwnership(f, users, sessions)).toThrow();
    },
  );
  it("finalizes reserved identities and verifies on independent connection", async () => {
    const f = fixture(),
      log = journal(f),
      tx = fakeTx();
    tx.user.findMany.mockResolvedValue(
      f.users.map((u) => ({ ...u, lastName: f.runId })),
    );
    tx.session.findMany.mockResolvedValue(
      f.sessions.map((s) => ({ ...s, userAgent: "official-d1:" + f.runId })),
    );
    tx.user.updateMany.mockResolvedValue({ count: 8 });
    tx.session.updateMany.mockResolvedValue({ count: 10 });
    db.checked.mockImplementation((work) => work(tx));
    db.observe.mockImplementation((work) =>
      work({
        query: vi.fn().mockResolvedValue({
          rows: [{ users: 8, sessions: 10, invalid: false }],
        }),
      }),
    );
    await finalize(f, log);
    expect(log.state.credentialsDisabled).toBe(true);
    expect(tx.session.updateMany.mock.calls[0]![0].where.id.in).toEqual(
      f.sessions.map((s) => s.id),
    );
    expect(
      JSON.stringify(log.state).includes(
        tx.user.updateMany.mock.calls[0]![0].data.passwordHash,
      ),
    ).toBe(false);
  });
  it("stops finalization before modifications when actual ownership differs", async () => {
    const f = fixture(),
      tx = fakeTx();
    tx.user.findMany.mockResolvedValue([
      {
        id: f.users[0]!.id,
        email: "foreign@example.invalid",
        lastName: f.runId,
      },
    ]);
    tx.session.findMany.mockResolvedValue([]);
    db.checked.mockImplementation((work) => work(tx));
    await expect(finalize(f, journal(f))).rejects.toThrow("D1_USER_OWNERSHIP");
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.session.updateMany).not.toHaveBeenCalled();
  });
  it("does not certify complete fixtures after an entirely reverted preparation", async () => {
    const f = fixture(),
      tx = fakeTx(),
      log = journal(f);
    tx.user.findMany.mockResolvedValue([]);
    tx.session.findMany.mockResolvedValue([]);
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    tx.session.updateMany.mockResolvedValue({ count: 0 });
    db.checked.mockImplementation((work) => work(tx));
    db.observe.mockImplementation((work) =>
      work({
        query: vi.fn().mockResolvedValue({
          rows: [{ users: 0, sessions: 0, invalid: false }],
        }),
      }),
    );
    await finalize(f, log);
    expect(log.state.credentialsDisabled).toBe(false);
    expect(log.state.diagnostics).toContainEqual({
      kind: "d1-partial-finalization",
      users: 0,
      sessions: 0,
    });
  });
  it("refuses independent verification showing usable credentials", async () => {
    const f = fixture(),
      tx = fakeTx(),
      log = journal(f);
    tx.user.findMany.mockResolvedValue(
      f.users.map((u) => ({ ...u, lastName: f.runId })),
    );
    tx.session.findMany.mockResolvedValue(
      f.sessions.map((s) => ({ ...s, userAgent: "official-d1:" + f.runId })),
    );
    tx.user.updateMany.mockResolvedValue({ count: 8 });
    tx.session.updateMany.mockResolvedValue({ count: 10 });
    db.checked.mockImplementation((work) => work(tx));
    db.observe.mockImplementation((work) =>
      work({
        query: vi.fn().mockResolvedValue({
          rows: [{ users: 8, sessions: 10, invalid: true }],
        }),
      }),
    );
    await expect(finalize(f, log)).rejects.toThrow(
      "D1_CREDENTIAL_VERIFICATION",
    );
    expect(log.state.credentialsDisabled).not.toBe(true);
  });
});
describe("D1 same-transaction read proof", () => {
  const identity = {
    database: target.database,
    username: target.role,
    session_user: target.role,
    address: target.serverAddress,
    port: target.serverPort,
    version: target.serverVersion,
    recovery: false,
    unsafe_role: false,
    read_only: "on",
    isolation: "repeatable read",
  };
  it("verifies mode before forwarding academic SQL on that transaction", async () => {
    const query = vi.fn().mockResolvedValue([]),
      proof = vi.fn().mockResolvedValue([identity]);
    const tx = {
      $queryRaw: query,
      $queryRawUnsafe: proof,
    } as unknown as Prisma.TransactionClient;
    await instrumentReadTransaction(tx, "SELECT identity")
      .$queryRaw`SELECT now()`;
    expect(proof.mock.invocationCallOrder[0]!).toBeLessThan(
      query.mock.invocationCallOrder[0]!,
    );
    expect(readProof.verified).toBe(1);
  });
  it.each([
    { read_only: "off" },
    { isolation: "read committed" },
    { database: "kaqchikel" },
  ])("fails closed %#", async (changes) => {
    const query = vi.fn(),
      proof = vi.fn().mockResolvedValue([{ ...identity, ...changes }]);
    const tx = {
      $queryRaw: query,
      $queryRawUnsafe: proof,
    } as unknown as Prisma.TransactionClient;
    await expect(
      instrumentReadTransaction(tx, "SELECT identity").$queryRaw`SELECT now()`,
    ).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
    expect(readProof.verified).toBe(0);
  });
});
