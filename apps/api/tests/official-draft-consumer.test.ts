import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_B3_CONSUMER_FAILURE";

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.");
});

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $disconnect: vi.fn(),
  },
}));

vi.mock("../src/modules/assessments/assessment.repository.js", () => ({
  assessmentRepository: {},
}));

vi.mock("../src/modules/assessments/assessment.routes.js", () => ({
  createAdminAssessmentRouter: vi.fn(() => {
    throw new Error("TEST_ISOLATION_VIOLATION: Router no permitido.");
  }),
}));

vi.mock("../src/app.js", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: Aplicación real no permitida.");
});

vi.mock("argon2", () => ({
  default: {
    argon2id: 2,

    hash: async () => "synthetic-test-hash",
  },
}));

vi.mock("./official-draft/authorization.js", () => ({
  authorizeRun: () => ({
    runId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  }),
}));

vi.mock("./official-draft/database.js", () => ({
  checked: vi.fn(),
  observe: vi.fn(),
  inventory: vi.fn(),
}));

vi.mock("./official-draft/credential-finalization.js", () => ({
  finalizeDraftCredentials: vi.fn(),
}));

vi.mock("./official-draft/scenarios.js", () => ({
  scenarios: vi.fn(() => {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: Escenarios reales no permitidos.",
    );
  }),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();

  return {
    ...actual,

    writeFileSync: vi.fn(actual.writeFileSync),
  };
});

import { prisma } from "../src/lib/prisma.js";

import { checked, observe, inventory } from "./official-draft/database.js";

import { finalizeDraftCredentials } from "./official-draft/credential-finalization.js";

import { runDraftExecution } from "./official-draft/execution.js";

let parent: string;
let root: string;

const failPhases = new Set<string>();

const attemptedWrites: string[] = [];

const failedWrites: string[] = [];

const client = {
  query: vi.fn(),
};

beforeEach(async () => {
  vi.resetAllMocks();

  parent = mkdtempSync(join(tmpdir(), "kaqchikel-b3-consumer-"));

  root = join(parent, "runs");

  failPhases.clear();

  attemptedWrites.length = 0;
  failedWrites.length = 0;

  client.query.mockResolvedValue({
    rowCount: 0,
    rows: [],
  });

  vi.mocked(observe).mockImplementation(async (action) =>
    action(client as unknown as Client),
  );

  vi.mocked(inventory).mockResolvedValue({});

  // Simular un fallo durante la preparación.
  // Nunca ejecutar la transacción real.

  vi.mocked(checked).mockRejectedValue(new Error(PRIVATE_MARKER));

  vi.mocked(finalizeDraftCredentials).mockResolvedValue({
    userPresent: true,
    sessionIds: [],
  });

  vi.mocked(prisma.$disconnect).mockResolvedValue(undefined);

  const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");

  vi.mocked(writeFileSync).mockImplementation((path, data, options) => {
    if (
      path === join(root, RUN_ID, "manifest.json.tmp") &&
      typeof data === "string"
    ) {
      const candidate = JSON.parse(data) as {
        phase: string;
      };

      attemptedWrites.push(candidate.phase);

      if (failPhases.has(candidate.phase)) {
        failedWrites.push(candidate.phase);

        throw new Error(PRIVATE_MARKER);
      }
    }

    actualFs.writeFileSync(path, data, options);
  });
});

afterEach(() => {
  vi.restoreAllMocks();

  vi.mocked(writeFileSync).mockReset();

  rmSync(parent, {
    recursive: true,
    force: true,
  });
});

function readManifest() {
  return JSON.parse(
    readFileSync(join(root, RUN_ID, "manifest.json"), "utf8"),
  ) as {
    runId: string;
    phase: string;
    phases: string[];
    credentialsDisabled: boolean;
    owned: Record<string, string[]>;
    diagnostics?: object[];
    failure?: string;
  };
}

function expectRetainedEvidence(): void {
  const manifest = readManifest();

  expect(manifest.runId).toBe(RUN_ID);

  expect(manifest.failure).toBeTruthy();

  expect(manifest.phases).not.toContain("retained-and-verified");

  expect(readFileSync(join(root, "active-run.lock"), "utf8")).toBe(RUN_ID);

  expect(JSON.stringify(manifest)).not.toContain(PRIVATE_MARKER);
}

async function expectFailedExecution(): Promise<void> {
  await expect(runDraftExecution(root)).rejects.toThrow(
    "OFFICIAL_B3_FAILED_REVIEW_MANIFEST_NO_RETRY",
  );

  expect(prisma.$disconnect).toHaveBeenCalledTimes(1);

  expect(vi.isMockFunction(console.error)).toBe(false);

  expectRetainedEvidence();
}

describe("B3 - Consumidor real con infraestructura simulada", () => {
  it("no inicia fixtures ni finalización si falla el registro obligatorio previo", async () => {
    failPhases.add("before-fixtures");

    await expectFailedExecution();

    expect(checked).not.toHaveBeenCalled();

    expect(finalizeDraftCredentials).not.toHaveBeenCalled();

    expect(failedWrites).toEqual(["before-fixtures"]);

    expect(readManifest().credentialsDisabled).toBe(false);

    expect(readManifest().phase).toBe("manual-reconciliation-required");
  });

  it("intenta finalizar con la identidad reservada después de fallar la preparación", async () => {
    await expectFailedExecution();

    expect(checked).toHaveBeenCalledTimes(1);

    const manifest = readManifest();

    expect(finalizeDraftCredentials).toHaveBeenCalledExactlyOnceWith({
      runId: RUN_ID,

      userId: manifest.owned.users?.[0],
    });

    expect(manifest.credentialsDisabled).toBe(true);

    expect(manifest.phase).toBe("manual-reconciliation-required");

    expect(checked).toHaveBeenCalledTimes(1);
  });

  it("intenta finalizar aunque falle el registro del error principal", async () => {
    failPhases.add("failed-at-fixtures-manual-reconciliation-required");

    await expectFailedExecution();

    expect(finalizeDraftCredentials).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual([
      "failed-at-fixtures-manual-reconciliation-required",
    ]);

    expect(readManifest().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "b3-journal-failure",

          code: "OFFICIAL_B3_WORK_FAILURE_SAVE_FAILED",
        }),
      ]),
    );
  });

  it("intenta finalizar aunque falle el registro previo de credenciales", async () => {
    failPhases.add("b3-before-credential-finalization");

    await expectFailedExecution();

    expect(finalizeDraftCredentials).toHaveBeenCalledTimes(1);

    expect(failedWrites).toEqual(["b3-before-credential-finalization"]);

    expect(readManifest().credentialsDisabled).toBe(true);

    expect(readManifest().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "OFFICIAL_B3_BEFORE_FINALIZATION_SAVE_FAILED",
        }),
      ]),
    );
  });

  it("conserva el fallo principal si también falla el finalizador", async () => {
    vi.mocked(finalizeDraftCredentials).mockRejectedValueOnce(
      new Error(PRIVATE_MARKER),
    );

    await expectFailedExecution();

    expect(finalizeDraftCredentials).toHaveBeenCalledTimes(1);

    expect(readManifest().credentialsDisabled).toBe(false);

    expect(readManifest().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",
        }),
      ]),
    );
  });

  it("restaura la consola y conserva evidencias aunque falle la desconexión", async () => {
    vi.mocked(prisma.$disconnect).mockRejectedValueOnce(
      new Error(PRIVATE_MARKER),
    );

    await expectFailedExecution();

    expect(finalizeDraftCredentials).toHaveBeenCalledTimes(1);

    expect(readManifest().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "OFFICIAL_B3_FINALIZATION_OR_CLEANUP_FAILED",
        }),
      ]),
    );

    expect(readManifest().phase).toBe("manual-reconciliation-required");
  });

  it("no reintenta el guardado terminal cuando falla", async () => {
    failPhases.add("manual-reconciliation-required");

    await expectFailedExecution();

    expect(finalizeDraftCredentials).toHaveBeenCalledTimes(1);

    expect(
      attemptedWrites.filter(
        (phase) => phase === "manual-reconciliation-required",
      ),
    ).toHaveLength(1);

    expect(failedWrites).toEqual(["manual-reconciliation-required"]);

    expect(readManifest().phase).toBe("b3-credential-finalization-verified");
  });
});
