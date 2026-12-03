import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import type { Journal } from "./official-draft/plan.js";

const mock = vi.hoisted(() => ({
  verify: vi.fn(),
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  construct: vi.fn(),
}));

vi.mock("pg", () => ({
  Client: class {
    constructor(options: unknown) {
      mock.construct(options);
    }
    connect = mock.connect;
    query = mock.query;
    end = mock.end;
  },
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));

vi.mock("./official-support/isolation.js", async (original) => ({
  ...(await original<typeof import("./official-support/isolation.js")>()),
  verifyDestination: mock.verify,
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

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

import {
  archiveAuthorization,
  authorization,
  versionAuthorization,
  authorizeRun,
  preflight,
} from "./official-publish/authorization.js";
import {
  archiveEvidence,
  archiveNegativeCases,
  archiveExpectedCounts,
  assertArchiveEvidence,
  isArchivedStartRejection,
} from "./official-publish/archive-evidence.js";
import { verifyArchived } from "./official-publish/archive-scenarios.js";
import { inventory } from "./official-draft/database.js";

const runId = "11111111-1111-4111-8111-111111111111";
const url =
  "postgresql://kaqchikel_ensayo_72a1b2c3:synthetic@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";
const common = {
  NODE_ENV: "test",
  OFFICIAL_TEST_ENV: "disposable-development",
  OFFICIAL_TEST_DATABASE_URL: url,
};
const env = {
  ...common,
  OFFICIAL_C5_RUN_ID: runId,
  OFFICIAL_C5_WRITE_AUTHORIZATION: archiveAuthorization,
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.verify.mockResolvedValue(undefined);
  mock.connect.mockResolvedValue(undefined);
  mock.end.mockResolvedValue(undefined);
  mock.query.mockResolvedValue({ rows: [{ allowed: true }] });
});
describe("C5 authorization without PostgreSQL", () => {
  it.each([
    ["C3", authorization],
    ["C4", versionAuthorization],
    ["C5", archiveAuthorization],
  ])("preserves exclusive %s authorization", (mode, marker) => {
    const cfg = {
      ...common,
      ["OFFICIAL_" + mode + "_RUN_ID"]: runId,
      ["OFFICIAL_" + mode + "_WRITE_AUTHORIZATION"]: marker,
    };
    expect(authorizeRun(cfg)).toEqual({ runId, url, mode });
    expect(mock.construct).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { ...env, OFFICIAL_C5_RUN_ID: undefined },
    { ...env, OFFICIAL_C5_WRITE_AUTHORIZATION: undefined },
    { ...env, OFFICIAL_C5_WRITE_AUTHORIZATION: versionAuthorization },
    { ...env, OFFICIAL_C5_RUN_ID: "../escape" },
    { ...env, OFFICIAL_C5_RUN_ID: "11111111-1111-1111-8111-111111111111" },
    { ...env, NODE_ENV: "development" },
    { ...env, OFFICIAL_TEST_ENV: undefined },
    { ...env, OFFICIAL_TEST_DATABASE_URL: undefined, DATABASE_URL: url },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: url.replace(
        "/kaqchikel_ensayo_20261119_72a1b2c3",
        "/kaqchikel",
      ),
    },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: url.replace("localhost", "127.0.0.1"),
    },
    { ...env, OFFICIAL_TEST_DATABASE_URL: url.replace("5433", "5432") },
    {
      ...env,
      OFFICIAL_TEST_DATABASE_URL: url.replace(
        "kaqchikel_ensayo_72a1b2c3:",
        "postgres:",
      ),
    },
  ])("fails closed before any connection %#", async (cfg) => {
    await expect(preflight(cfg)).rejects.toThrow();
    expect(mock.verify).not.toHaveBeenCalled();
    expect(mock.construct).not.toHaveBeenCalled();
  });
  it.each([
    ["C3", "RUN_ID"],
    ["C3", "WRITE_AUTHORIZATION"],
    ["C4", "RUN_ID"],
    ["C4", "WRITE_AUTHORIZATION"],
  ])("rejects partial %s %s alongside C5", (mode, key) => {
    expect(() =>
      authorizeRun({ ...env, ["OFFICIAL_" + mode + "_" + key]: "" }),
    ).toThrow("OFFICIAL_PUBLICATION_AMBIGUOUS_AUTHORIZATION");
  });
  it("rejects three modes and preserves the C3/C4 mutual exclusion", () => {
    const both = {
      ...common,
      OFFICIAL_C3_RUN_ID: runId,
      OFFICIAL_C4_RUN_ID: runId,
    };
    expect(() => authorizeRun(both)).toThrow(
      "OFFICIAL_PUBLICATION_AMBIGUOUS_AUTHORIZATION",
    );
    expect(() => authorizeRun({ ...both, OFFICIAL_C5_RUN_ID: runId })).toThrow(
      "OFFICIAL_PUBLICATION_AMBIGUOUS_AUTHORIZATION",
    );
  });
  it("normalizes UUID case, never falls back to the normal DATABASE_URL", () => {
    const uppercase = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    expect(
      authorizeRun({
        ...env,
        OFFICIAL_C5_RUN_ID: uppercase,
        DATABASE_URL: "forbidden",
      }).runId,
    ).toBe(uppercase.toLowerCase());
    expect(authorizeRun({ ...env, DATABASE_URL: "forbidden" }).url).toBe(url);
  });
  it("checks identity/checksum before read-only base and academic permissions", async () => {
    expect((await preflight(env)).mode).toBe("C5");
    expect(mock.verify).toHaveBeenCalledExactlyOnceWith(url);
    expect(mock.verify.mock.invocationCallOrder[0]!).toBeLessThan(
      mock.construct.mock.invocationCallOrder[0]!,
    );
    expect(mock.construct.mock.calls[0]![0].options).toContain(
      "default_transaction_read_only=on",
    );
    expect(mock.query).toHaveBeenCalledTimes(2);
    expect(mock.query.mock.calls[1]![1]).toEqual([
      [
        "public.enrollments",
        "public.assessment_attempts",
        "public.assessment_responses",
        "public.assessment_submissions",
        "public.assessment_item_results",
        "public.assessment_grade_reviews",
      ],
    ]);
    expect(mock.query.mock.calls[1]![0]).toContain(
      "'public.assessment_attempts','UPDATE'",
    );
    expect(mock.query.mock.calls[1]![0]).toContain(
      "has_any_column_privilege(current_user,'public.enrollments','UPDATE')",
    );
    expect(mock.query.mock.calls[1]![0]).toContain(
      "has_any_column_privilege(current_user,'public.assessment_submissions','UPDATE')",
    );
    expect(
      mock.query.mock.calls.every(
        (args) =>
          !/\b(?:GRANT|INSERT INTO|UPDATE\s+public|DELETE FROM)\b/i.test(
            args[0],
          ),
      ),
    ).toBe(true);
    expect(mock.end).toHaveBeenCalledTimes(1);
  });
  it.each(["C3", "C4"])(
    "does not require additional academic permissions for %s",
    async (mode) => {
      await preflight({
        ...common,
        ["OFFICIAL_" + mode + "_RUN_ID"]: runId,
        ["OFFICIAL_" + mode + "_WRITE_AUTHORIZATION"]:
          mode === "C3" ? authorization : versionAuthorization,
      });
      expect(mock.query).toHaveBeenCalledTimes(1);
    },
  );
  it("stops before connecting when identity verification fails", async () => {
    mock.verify.mockRejectedValue(new Error("safe isolation failure"));
    await expect(preflight(env)).rejects.toThrow("safe isolation failure");
    expect(mock.construct).not.toHaveBeenCalled();
  });
  it.each([false, null, undefined])(
    "does not grant missing academic privileges %#",
    async (allowed) => {
      mock.query
        .mockResolvedValueOnce({ rows: [{ allowed: true }] })
        .mockResolvedValueOnce({ rows: [{ allowed }] });
      await expect(preflight(env)).rejects.toThrow(
        "OFFICIAL_B3_PRIVILEGES_FAILED_NO_GRANTS",
      );
      expect(mock.end).toHaveBeenCalledTimes(1);
    },
  );
});

function completed(editWon = false): Journal["state"] {
  return {
    runId,
    phase: "c5-scenarios-verified",
    phases: ["c5-scenarios-verified"],
    rollback: true,
    persistence: true,
    raceVerified: true,
    credentialsDisabled: true,
    owned: Object.fromEntries(
      Object.entries(archiveExpectedCounts(editWon)).map(([table, n]) => [
        table,
        Array.from({ length: n }, (_, i) => table + ":" + i),
      ]),
    ),
    diagnostics: [
      ...archiveEvidence.map((kind) => ({
        kind,
        ok: true,
        reasonAudited: true,
        versionsPreserved: true,
        draftPreserved: true,
        reachedAudit: true,
        duplicateRejected: true,
        databaseUnchanged: true,
        bothWaitersObserved: true,
        open: true,
        submitted: true,
        responses: true,
        receipts: true,
        results: true,
        reviews: true,
        rolledBack: true,
        sqlstate: "23514",
        expectedMessage: true,
        statuses: kind === "c5-mixed-race" && editWon ? [409, 200] : [200, 409],
        ...(kind === "c5-mixed-race" ? { editWon } : {}),
      })),
      ...archiveNegativeCases.map((scenario) => {
        const status = ["c5-missing-reason", "c5-invalid-reason"].includes(
          scenario,
        )
          ? 400
          : 409;
        return {
          kind: "http",
          scenario,
          actual: status,
          expected: status,
          domainMatches: true,
        };
      }),
    ],
  };
}
describe("C5 terminal evidence requirements", () => {
  it.each([false, true])(
    "accepts only the exact inventory for editWon=%s",
    (editWon) => {
      const state = completed(editWon);
      expect(() => assertArchiveEvidence(state)).not.toThrow();
      expect(
        Object.values(archiveExpectedCounts(editWon)).reduce(
          (a, b) => a + b,
          0,
        ),
      ).toBe(editWon ? 46 : 45);
    },
  );
  it.each(archiveEvidence)("requires %s", (kind) => {
    const state = completed();
    state.diagnostics = state.diagnostics!.filter(
      (d) => (d as { kind: string }).kind !== kind,
    );
    expect(() => assertArchiveEvidence(state)).toThrow(
      "OFFICIAL_C5_INCOMPLETE_EVIDENCE",
    );
  });
  it.each(archiveNegativeCases)(
    "requires expected status/domain for %s",
    (scenario) => {
      const state = completed();
      (
        state.diagnostics!.find(
          (d) => (d as { scenario: string }).scenario === scenario,
        ) as { domainMatches: boolean }
      ).domainMatches = false;
      expect(() => assertArchiveEvidence(state)).toThrow();
    },
  );
  it.each(Object.keys(archiveExpectedCounts(false)))(
    "rejects missing owned row in %s",
    (table) => {
      const state = completed();
      state.owned[table]!.pop();
      expect(() => assertArchiveEvidence(state)).toThrow();
    },
  );
  it("rejects arbitrary extra rows and duplicate keys", () => {
    const state = completed();
    state.owned.media_files = ["unexpected"];
    expect(() => assertArchiveEvidence(state)).toThrow();
    delete state.owned.media_files;
    state.owned.users![1] = state.owned.users![0]!;
    expect(() => assertArchiveEvidence(state)).toThrow();
  });
  it("requires completed phase and a unique race outcome", () => {
    const state = completed();
    state.phases = [];
    expect(() => assertArchiveEvidence(state)).toThrow();
    state.phases = ["c5-scenarios-verified"];
    state.diagnostics!.push({
      kind: "c5-mixed-race",
      ok: true,
      editWon: false,
    });
    expect(() => assertArchiveEvidence(state)).toThrow();
  });
  it.each([
    ["c5-archive-primary", "reasonAudited"],
    ["c5-archive-secondary", "draftPreserved"],
    ["c5-rollback", "reachedAudit"],
    ["c5-rollback", "duplicateRejected"],
    ["c5-rollback", "databaseUnchanged"],
    ["c5-double-race", "bothWaitersObserved"],
    ["c5-mixed-race", "bothWaitersObserved"],
    ["c5-academic-preserved", "open"],
    ["c5-academic-preserved", "reviews"],
    ["c5-start-positive", "rolledBack"],
    ["c5-start-rejected", "expectedMessage"],
  ])("rejects unverified %s/%s despite generic ok", (kind, flag) => {
    const state = completed();
    const entry = state.diagnostics!.find(
      (d) => (d as { kind: string }).kind === kind,
    ) as Record<string, unknown>;
    entry[flag] = false;
    expect(() => assertArchiveEvidence(state)).toThrow();
  });
  it("rejects a wrong but matching negative status and inconsistent race winner", () => {
    const state = completed();
    const entry = state.diagnostics!.find(
      (d) => (d as { scenario?: string }).scenario === "c5-missing-reason",
    ) as Record<string, unknown>;
    entry.actual = entry.expected = 409;
    expect(() => assertArchiveEvidence(state)).toThrow();
    entry.actual = entry.expected = 400;
    const race = state.diagnostics!.find(
      (d) => (d as { kind: string }).kind === "c5-mixed-race",
    ) as Record<string, unknown>;
    race.editWon = true;
    expect(() => assertArchiveEvidence(state)).toThrow();
    race.editWon = false;
    race.statuses = [200, 200];
    expect(() => assertArchiveEvidence(state)).toThrow();
  });
});
describe("C5 archived-start rejection classifier", () => {
  it.each([
    { code: "23514", message: "Inicio no autorizado" },
    {
      meta: {
        driverAdapterError: {
          cause: {
            originalCode: "23514",
            originalMessage: "Inicio no autorizado",
          },
        },
      },
    },
    { meta: { code: "23514", message: "ERROR: Inicio no autorizado" } },
  ])("accepts exact SQLSTATE and message in the same cause %#", (error) => {
    expect(isArchivedStartRejection(error)).toBe(true);
  });
  it.each([
    { code: "23514", message: "Cupo o número de intento inválido" },
    { code: "23514", message: "Fuera de plazo" },
    { code: "23505", message: "Inicio no autorizado" },
    { code: "42501", message: "Inicio no autorizado" },
    { code: "23503", message: "Inicio no autorizado" },
    { code: "23514", other: { message: "Inicio no autorizado" } },
    new Error("Inicio no autorizado"),
    null,
  ])("rejects unrelated failure %#", (error) => {
    expect(isArchivedStartRejection(error)).toBe(false);
  });
  it("terminates on cyclic errors", () => {
    const error: { cause?: unknown } = {};
    error.cause = error;
    expect(isArchivedStartRejection(error)).toBe(false);
  });
});
describe("C5 composite inventory selectors", () => {
  it.each([
    ["assessment_responses", "attempt:question", "text", "t.attempt_id::text"],
    [
      "assessment_item_results",
      "attempt:question",
      "text",
      "t.question_id::text",
    ],
    ["assessment_submissions", runId, "uuid", "t.attempt_id"],
    ["assessment_attempts", runId, "uuid", "t.id"],
  ])(
    "uses bounded parameterized ownership keys for %s",
    async (table, key, type, expression) => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ name: table }] })
        .mockResolvedValueOnce({ rows: [{ count: 0 }] })
        .mockResolvedValueOnce({ rows: [{ hash: "empty" }] });
      const client = { query } as unknown as Client;
      expect(await inventory(client, { [table]: [key] })).toEqual({
        [table]: { count: 0, hash: "empty" },
      });
      for (const call of query.mock.calls.slice(1)) {
        expect(call[0]).toContain(expression);
        expect(call[0]).toContain("$1::" + type + "[]");
        expect(call[1]).toEqual([[key]]);
        expect(call[0]).not.toContain(key);
      }
      expect(mock.construct).not.toHaveBeenCalled();
    },
  );
});

function snapshots() {
  const before = {
    assessment: {
      id: "a",
      status: "PUBLISHED",
      revision: 4,
      published_version_id: "v",
      definition: {
        id: "a",
        status: "PUBLISHED",
        revision: 4,
        published_version_id: "v",
        course_id: "c",
        retention: "HIGHEST",
      },
    },
    versions: [
      {
        id: "v",
        number: 1,
        sealed_at: new Date(0),
        definition: { title: "ä" },
      },
      { id: "d", number: 2, sealed_at: null, definition: { title: "draft" } },
    ],
    questions: [{ id: "q", version_id: "v", definition: { weight: 1 } }],
    options: [{ id: "o", question_id: "q", definition: { label: "tz’" } }],
    audits: [
      {
        id: "old",
        action: "ASSESSMENT_CREATED",
        actor_user_id: "admin",
        old_values: {},
        new_values: {},
      },
    ],
  };
  const after = structuredClone(before);
  after.assessment.status = "ARCHIVED";
  after.assessment.revision = 5;
  after.assessment.definition.status = "ARCHIVED";
  after.assessment.definition.revision = 5;
  after.audits.push({
    id: "new",
    action: "ASSESSMENT_ARCHIVED",
    actor_user_id: "admin",
    old_values: { status: "PUBLISHED", revision: 4, publishedVersionId: "v" },
    new_values: {
      status: "ARCHIVED",
      revision: 5,
      publishedVersionId: "v",
      reason: "Retiro sintético C5 — ä tz’",
    },
  });
  return { before, after };
}
describe("C5 full persisted archive comparison", () => {
  it("accepts exactly one archive audit and unchanged history/draft/pointer", () => {
    const { before, after } = snapshots();
    expect(() => verifyArchived(before, after, "admin")).not.toThrow();
  });
  it.each([
    "revision",
    "pointer",
    "hierarchy",
    "sealed",
    "draft",
    "question",
    "option",
    "audit",
    "actor",
    "reason",
    "oldAudit",
  ])("rejects changed %s", (field) => {
    const { before, after } = snapshots();
    if (field === "revision") after.assessment.revision = 6;
    if (field === "pointer") after.assessment.published_version_id = "other";
    if (field === "hierarchy") after.assessment.definition.course_id = "other";
    if (field === "sealed") after.versions[0]!.definition.title = "changed";
    if (field === "draft") after.versions[1]!.sealed_at = new Date();
    if (field === "question") after.questions[0]!.definition.weight = 2;
    if (field === "option") after.options[0]!.definition.label = "changed";
    if (field === "audit") after.audits.pop();
    if (field === "actor") after.audits[1]!.actor_user_id = "other";
    if (field === "reason") after.audits[1]!.new_values = { reason: "wrong" };
    if (field === "oldAudit") after.audits[0]!.action = "changed";
    expect(() => verifyArchived(before, after, "admin")).toThrow();
  });
});
