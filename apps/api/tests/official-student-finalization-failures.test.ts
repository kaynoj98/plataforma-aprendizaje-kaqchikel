import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_JOURNAL_FAILURE";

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

vi.mock("./official-student/authorization.js", () => ({
  authorizeRun: () => ({
    runId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  }),
}));

vi.mock("./official-student/database.js", () => ({
  observe: async (work: (client: object) => Promise<unknown>) => work({}),

  inventory: async () => ({}),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();

  return {
    ...actual,

    writeFileSync: vi.fn(actual.writeFileSync),
  };
});

import {
  withStudentRun,
  type StudentRunPlan,
} from "./official-student/execution.js";

let root: string;

const failOnce = new Set<string>();

const failedWrites: string[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "kaqchikel-d1-finalization-"));

  failOnce.clear();
  failedWrites.length = 0;

  const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");

  vi.mocked(writeFileSync).mockImplementation((path, data, options) => {
    const expectedPath = join(root, RUN_ID, "manifest.json.tmp");

    if (path === expectedPath && typeof data === "string") {
      const candidate = JSON.parse(data) as {
        phase: string;
      };

      if (failOnce.delete(candidate.phase)) {
        failedWrites.push(candidate.phase);

        throw new Error(PRIVATE_MARKER);
      }
    }

    actualFs.writeFileSync(path, data, options);
  });
});

afterEach(() => {
  vi.mocked(writeFileSync).mockReset();

  failOnce.clear();

  rmSync(root, {
    recursive: true,
    force: true,
  });
});

function makeFixtures(plan: StudentRunPlan) {
  return {
    owned: {
      users: [plan.userId],
      courses: [plan.courseId],
      course_levels: [plan.levelId],
      course_units: [plan.unitId],
      sessions: [],
    },
  };
}

function readManifest() {
  return JSON.parse(
    readFileSync(join(root, RUN_ID, "manifest.json"), "utf8"),
  ) as {
    phase: string;
    phases: string[];
    failure?: string;
    credentialsDisabled: boolean;
    diagnostics?: object[];
  };
}

function expectPendingReconciliation(): void {
  const lockPath = join(root, "active-run.lock");

  expect(existsSync(lockPath)).toBe(true);

  expect(readFileSync(lockPath, "utf8")).toBe(RUN_ID);

  const manifest = readManifest();

  expect(manifest.phase).toBe("d1-manual-reconciliation-required");

  expect(manifest.failure).toBeTruthy();

  expect(manifest.phases).not.toContain("retained-and-verified");

  expect(JSON.stringify(manifest)).not.toContain(PRIVATE_MARKER);
}

function expectJournalFailure(stage: string, phase: string): void {
  expect(readManifest().diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "d1-journal-failure",
        stage,
        phase,
      }),
    ]),
  );
}

describe("D1 - Finalización ante fallos del manifiesto", () => {
  it("no inicia fixtures si falla su registro previo", async () => {
    failOnce.add("d1-before-fixtures");

    const work = vi.fn(async () => {});
    const finalize = vi.fn(async () => {});

    await expect(
      withStudentRun(makeFixtures, work, finalize, root),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(work).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();

    expect(failedWrites).toEqual(["d1-before-fixtures"]);

    expectPendingReconciliation();
  });

  it("intenta finalizar aunque falle el guardado previo a la finalización", async () => {
    failOnce.add("d1-before-credential-finalization");

    const work = vi.fn(async () => {});
    const finalize = vi.fn(async () => {});

    await expect(
      withStudentRun(makeFixtures, work, finalize, root),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(work).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual(["d1-before-credential-finalization"]);

    expect(readManifest().failure).toBe("D1_FAILED_JOURNAL");

    expectJournalFailure(
      "before-finalization",
      "d1-before-credential-finalization",
    );

    expectPendingReconciliation();
  });

  it("intenta finalizar si falla el registro del error principal", async () => {
    const work = vi.fn(async () => {
      failOnce.add("d1-before-fixtures");

      throw new Error(PRIVATE_MARKER);
    });

    const finalize = vi.fn(async () => {});

    await expect(
      withStudentRun(makeFixtures, work, finalize, root),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(work).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual(["d1-before-fixtures"]);

    expect(readManifest().failure).toBe("D1_FAILED_WORK");

    expectJournalFailure("work-failure", "d1-before-fixtures");

    expectPendingReconciliation();
  });

  it("intenta finalizar cuando fallan ambos registros", async () => {
    const work = vi.fn(async () => {
      failOnce.add("d1-before-fixtures");

      failOnce.add("d1-before-credential-finalization");

      throw new Error(PRIVATE_MARKER);
    });

    const finalize = vi.fn(async () => {});

    await expect(
      withStudentRun(makeFixtures, work, finalize, root),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(work).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual([
      "d1-before-fixtures",
      "d1-before-credential-finalization",
    ]);

    expect(readManifest().failure).toBe("D1_FAILED_WORK");

    expectJournalFailure("work-failure", "d1-before-fixtures");

    expectJournalFailure(
      "before-finalization",
      "d1-before-credential-finalization",
    );

    expectPendingReconciliation();
  });

  it("no declara éxito cuando fallan el registro y la finalización", async () => {
    failOnce.add("d1-before-credential-finalization");

    const work = vi.fn(async () => {});

    const finalize = vi.fn(async () => {
      throw new Error(PRIVATE_MARKER);
    });

    await expect(
      withStudentRun(makeFixtures, work, finalize, root),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(work).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual(["d1-before-credential-finalization"]);

    expect(readManifest().failure).toBe("D1_FAILED_JOURNAL");

    expectJournalFailure(
      "before-finalization",
      "d1-before-credential-finalization",
    );

    expect(readManifest().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "d1-failure",
          stage: "finalization",
        }),
      ]),
    );

    expectPendingReconciliation();
  });
});
