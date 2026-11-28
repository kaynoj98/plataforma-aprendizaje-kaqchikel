import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeFixtures, validateFixtures } from "./official-draft/fixtures.js";
import { editDraftSchema } from "../src/modules/assessments/assessment.draft-schema.js";
import {
  httpDiagnostic,
  safeFailure,
  sqlDiagnostic,
} from "./official-draft/diagnostics.js";
import {
  closeFailedRun,
  closeAuthorization,
  failedRun,
  reconciledReceipt,
  type ReadOnlyEvidence,
} from "./official-draft/reconciliation.js";
import { journal, makePlan } from "./official-draft/plan.js";
import { withExclusiveMaintenance } from "./official-draft/maintenance.js";

describe("real shared B3 payload constructors", () => {
  it.each([
    "initial",
    "replacement",
    "removal",
    "incomplete",
    "restored",
    "raceA",
    "raceB",
  ] as const)("%s is individually valid with production Zod", (name) => {
    const fixtures = makeFixtures();
    expect(editDraftSchema.safeParse(fixtures.bodies[name]).success).toBe(true);
    expect(() => validateFixtures(fixtures)).not.toThrow();
  });
  it("detects the original duplicate-position defect with its scenario name", () => {
    const f = makeFixtures();
    f.bodies.replacement.questions[1]!.position = 0;
    expect(() => validateFixtures(f)).toThrow("INVALID_FIXTURE_replacement");
  });
  it("shares UUIDs, removes intended items and preserves exact decimal weights", () => {
    const f = makeFixtures();
    expect(f.planned.map((q) => q.position)).toEqual([0, 1, 0, 1, 0]);
    expect(f.bodies.removal.questions[0]!.id).toBe(
      f.bodies.replacement.questions[0]!.id,
    );
    expect(f.bodies.removal.questions[0]!.options).toHaveLength(1);
    expect(f.bodies.incomplete.questions).toHaveLength(0);
    expect(f.bodies.raceA.questions[0]!.id).not.toBe(
      f.bodies.raceB.questions[0]!.id,
    );
    for (const body of Object.values(f.bodies))
      for (const q of body.questions) {
        expect(q.weight).toBe("1.2345");
        expect(q.options.some((o) => o.id === q.rubric.correctOptionKey)).toBe(
          true,
        );
      }
    expect(Object.values(f.bodies).map((b) => b.expectedRevision)).toEqual([
      1, 2, 3, 4, 5, 6, 6,
    ]);
  });
  it("multimedia and invalid option references remain structurally invalid", () => {
    const f = makeFixtures(),
      body = f.bodies.initial;
    expect(
      editDraftSchema.safeParse({
        ...body,
        questions: [{ ...body.questions[0], type: "IMAGE_RECOGNITION" }],
      }).success,
    ).toBe(false);
    expect(
      editDraftSchema.safeParse({
        ...body,
        questions: [
          {
            ...body.questions[0],
            rubric: { correctOptionKey: body.questions[1]!.options[0]!.id },
          },
        ],
      }).success,
    ).toBe(false);
    // Stale revisions and foreign UUIDs are structurally valid; DB/HTTP must reject.
    expect(
      editDraftSchema.safeParse({ ...body, expectedRevision: 1 }).success,
    ).toBe(true);
  });
});
it("diagnostics allowlist excludes bodies, credentials and raw SQL", () => {
  const secret = "private-token-and-correction";
  const response = {
    status: 400,
    body: { error: { code: secret }, rubric: secret },
    cookies: secret,
  };
  expect(JSON.stringify(httpDiagnostic(response, 200))).not.toContain(secret);
  expect(safeFailure(new Error(secret))).toBe("UNCLASSIFIED_FAILURE");
  expect(
    sqlDiagnostic({
      originalCode: "23514",
      originalMessage: secret + ' "assessment_versions_check"',
    }),
  ).toEqual({
    kind: "sql",
    expected: "23514",
    actual: "23514",
    expectedConstraint: "assessment_versions_check",
    constraint: "assessment_versions_check",
  });
});

function sandbox() {
  const root = mkdtempSync(resolve(tmpdir(), "b3-close-unit-"));
  const dir = resolve(root, failedRun);
  mkdirSync(dir);
  const raw = JSON.stringify({
    runId: failedRun,
    phase: "manual-reconciliation-required",
  });
  writeFileSync(resolve(dir, "manifest.json"), raw);
  writeFileSync(resolve(root, "active-run.lock"), failedRun);
  const hooks = {
    withExclusiveMaintenance: async (work: () => Promise<void>) => work(),
    assertNoActiveExecution: vi.fn(async () => undefined),
    revalidateReadOnly: vi.fn(
      async (hash: string): Promise<ReadOnlyEvidence> => ({
        runId: failedRun,
        manifestSha256: hash,
        identityAndChecksum: true,
        readOnly: true,
        allPreexistingRowsUnchanged: true,
        tablesChecked: 38,
        identifiedNewRows: 17,
        disabledUsers: 1,
        revokedSessions: 2,
        exactExpectedState: true,
      }),
    ),
  };
  return { root, dir, raw, hooks };
}
it("requires specific closure authorization before invoking audit adapters", async () => {
  const s = sandbox();
  await expect(closeFailedRun(s.root, "true", s.hooks)).rejects.toThrow(
    "NOT_AUTHORIZED",
  );
  expect(s.hooks.revalidateReadOnly).not.toHaveBeenCalled();
  expect(existsSync(resolve(s.root, "active-run.lock"))).toBe(true);
});
it("refuses closure when another execution is active", async () => {
  const s = sandbox();
  s.hooks.assertNoActiveExecution.mockRejectedValue(new Error("active"));
  await expect(
    closeFailedRun(s.root, closeAuthorization, s.hooks),
  ).rejects.toThrow();
  expect(s.hooks.revalidateReadOnly).not.toHaveBeenCalled();
});
it.each([
  "readOnly",
  "allPreexistingRowsUnchanged",
  "identityAndChecksum",
  "exactExpectedState",
] as const)("refuses invalid read-only evidence: %s", async (field) => {
  const s = sandbox(),
    original = s.hooks.revalidateReadOnly.getMockImplementation()!;
  s.hooks.revalidateReadOnly.mockImplementation(async (hash) => ({
    ...(await original(hash)),
    [field]: false,
  }));
  await expect(
    closeFailedRun(s.root, closeAuthorization, s.hooks),
  ).rejects.toThrow("REVALIDATION_FAILED");
  expect(readFileSync(resolve(s.dir, "manifest.json"), "utf8")).toBe(s.raw);
  expect(existsSync(resolve(s.root, "active-run.lock"))).toBe(true);
});
it("retains original evidence, adds a distinct receipt and only then releases its lock", async () => {
  const s = sandbox();
  await closeFailedRun(s.root, closeAuthorization, s.hooks);
  expect(readFileSync(resolve(s.dir, "manifest.json"), "utf8")).toBe(s.raw);
  expect(readFileSync(resolve(s.dir, "manifest.original.json"), "utf8")).toBe(
    s.raw,
  );
  expect(readFileSync(resolve(s.dir, "active-run.lock.original"), "utf8")).toBe(
    failedRun,
  );
  expect(reconciledReceipt(s.dir)).toBe(true);
  expect(existsSync(resolve(s.root, "active-run.lock"))).toBe(false);
  expect(() =>
    journal(makePlan("22222222-2222-4222-8222-222222222222"), s.root),
  ).not.toThrow();
});
it("a changed manifest or a forged terminal phase cannot bypass reconciliation", async () => {
  const s = sandbox();
  await closeFailedRun(s.root, closeAuthorization, s.hooks);
  writeFileSync(
    resolve(s.dir, "manifest.json"),
    JSON.stringify({
      runId: failedRun,
      phase: "failed-reconciled-and-retained",
    }),
  );
  expect(reconciledReceipt(s.dir)).toBe(false);
  expect(() =>
    journal(makePlan("22222222-2222-4222-8222-222222222222"), s.root),
  ).toThrow();
});
it("detects a changed lock after the audit and preserves it", async () => {
  const s = sandbox(),
    original = s.hooks.revalidateReadOnly.getMockImplementation()!;
  s.hooks.revalidateReadOnly.mockImplementation(async (hash) => {
    writeFileSync(resolve(s.root, "active-run.lock"), "another-run");
    return original(hash);
  });
  await expect(
    closeFailedRun(s.root, closeAuthorization, s.hooks),
  ).rejects.toThrow("EVIDENCE_CHANGED");
  expect(readFileSync(resolve(s.root, "active-run.lock"), "utf8")).toBe(
    "another-run",
  );
});

describe("B3 shared maintenance lock", () => {
  it("acquires and releases the maintenance lock", async () => {
    const { root } = sandbox();
    const lease = root + ".maintenance.lock";

    await withExclusiveMaintenance(root, async () => {
      expect(existsSync(lease)).toBe(true);
    });

    expect(existsSync(lease)).toBe(false);
  });

  it("rejects concurrent maintenance operations", async () => {
    const { root } = sandbox();
    const lease = root + ".maintenance.lock";

    await withExclusiveMaintenance(root, async () => {
      const original = readFileSync(lease, "utf8");

      await expect(
        withExclusiveMaintenance(root, async () => {
          throw new Error("MUST_NOT_EXECUTE");
        }),
      ).rejects.toMatchObject({
        code: "EEXIST",
      });

      expect(readFileSync(lease, "utf8")).toBe(original);
    });

    expect(existsSync(lease)).toBe(false);
  });

  it("releases its own lock after a controlled failure", async () => {
    const { root } = sandbox();
    const lease = root + ".maintenance.lock";

    await expect(
      withExclusiveMaintenance(root, async () => {
        throw new Error("CONTROLLED_FAILURE");
      }),
    ).rejects.toThrow("CONTROLLED_FAILURE");

    expect(existsSync(lease)).toBe(false);
  });
});
