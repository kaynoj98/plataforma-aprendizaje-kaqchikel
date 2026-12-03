import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();

  return {
    ...actual,
    writeFileSync: vi.fn(actual.writeFileSync),
  };
});

import { journal, makePlan } from "./official-draft/plan.js";

import { finalizeDraftWithEvidence } from "./official-draft/credential-evidence.js";

import type { DraftCredentialOwnership } from "./official-draft/credential-ownership.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_B3_EVIDENCE_FAILURE";

const BEFORE = "b3-before-credential-finalization";

const VERIFIED = "b3-credential-finalization-verified";

const FAILED = "b3-credential-finalization-failed";

const codes = {
  before: "OFFICIAL_B3_BEFORE_FINALIZATION_SAVE_FAILED",

  finalize: "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",

  mismatch: "OFFICIAL_B3_CREDENTIAL_EVIDENCE_MISMATCH",

  after: "OFFICIAL_B3_FINALIZATION_RESULT_SAVE_FAILED",
} as const;

const S1 = "11111111-1111-4111-8111-111111111111";

const S2 = "22222222-2222-4222-8222-222222222222";

const S3 = "33333333-3333-4333-8333-333333333333";

let root: string;

const failPhases = new Set<string>();

const failedWrites: string[] = [];

const attemptedWrites: string[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "kaqchikel-b3-evidence-"));

  failPhases.clear();
  failedWrites.length = 0;
  attemptedWrites.length = 0;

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
  vi.mocked(writeFileSync).mockReset();

  failPhases.clear();

  rmSync(root, {
    recursive: true,
    force: true,
  });
});

function prepare() {
  const log = journal(makePlan(RUN_ID), root);

  log.state.owned.sessions = [S1, S2];

  log.save("login-confirmed");

  attemptedWrites.length = 0;

  const finalize = vi.fn(
    async (): Promise<DraftCredentialOwnership> => ({
      userPresent: true,
      sessionIds: [S1, S2],
    }),
  );

  return {
    log,
    finalize,
  };
}

function readManifest() {
  return JSON.parse(
    readFileSync(join(root, RUN_ID, "manifest.json"), "utf8"),
  ) as {
    phase: string;
    phases: string[];
    owned: Record<string, string[]>;
    credentialsDisabled: boolean;
    failure?: string;
    diagnostics?: object[];
  };
}

function expectRetainedLock(): void {
  expect(readFileSync(join(root, "active-run.lock"), "utf8")).toBe(RUN_ID);

  const manifest = readManifest();

  expect(manifest.phases).not.toContain("retained-and-verified");

  expect(JSON.stringify(manifest)).not.toContain(PRIVATE_MARKER);
}

async function expectSafeFailure(
  operation: Promise<void>,
  expectedCodes: readonly string[],
): Promise<void> {
  const error: unknown = await operation.catch((failure: unknown) => failure);

  expect(error).toBeInstanceOf(AggregateError);

  if (!(error instanceof AggregateError)) {
    throw new Error("EXPECTED_EVIDENCE_AGGREGATE");
  }

  expect(error.message).toBe("OFFICIAL_B3_CREDENTIAL_EVIDENCE_FAILED");

  expect(
    error.errors.map((entry: unknown) =>
      entry instanceof Error ? entry.message : undefined,
    ),
  ).toEqual(expectedCodes);

  expect(Object.hasOwn(error, "cause")).toBe(false);

  for (const entry of error.errors as unknown[]) {
    expect(entry).toBeInstanceOf(Error);

    if (entry instanceof Error) {
      expect(Object.hasOwn(entry, "cause")).toBe(false);
    }
  }

  expect(
    inspect(error, {
      depth: 10,
      showHidden: true,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

describe("B3 - Evidencias de finalización de credenciales", () => {
  it("registra el resultado verificado sin cerrar la integración", async () => {
    const { log, finalize } = prepare();

    await expect(
      finalizeDraftWithEvidence(log, finalize),
    ).resolves.toBeUndefined();

    expect(finalize).toHaveBeenCalledTimes(1);

    expect(attemptedWrites).toEqual([BEFORE, VERIFIED]);

    const manifest = readManifest();

    expect(manifest.credentialsDisabled).toBe(true);

    expect(manifest.owned.sessions).toEqual([S1, S2]);

    expect(manifest.failure).toBeUndefined();

    expectRetainedLock();
  });

  it("conserva un fallo principal existente después de finalizar credenciales", async () => {
    const { log, finalize } = prepare();

    log.state.failure = "B3_PRIMARY_WORK_FAILURE";

    await finalizeDraftWithEvidence(log, finalize);

    expect(finalize).toHaveBeenCalledTimes(1);

    expect(readManifest().failure).toBe("B3_PRIMARY_WORK_FAILURE");

    expectRetainedLock();
  });

  const saveFailures = [
    {
      name: "guardado previo",
      phases: [BEFORE],
      expected: [codes.before],
    },
    {
      name: "guardado posterior",
      phases: [VERIFIED],
      expected: [codes.after],
    },
    {
      name: "ambos guardados",
      phases: [BEFORE, VERIFIED],
      expected: [codes.before, codes.after],
    },
  ];

  it.each(saveFailures)(
    "finaliza credenciales aunque falle $name",
    async ({ phases, expected }) => {
      const { log, finalize } = prepare();

      for (const phase of phases) {
        failPhases.add(phase);
      }

      await expectSafeFailure(
        finalizeDraftWithEvidence(log, finalize),
        expected,
      );

      expect(finalize).toHaveBeenCalledTimes(1);

      expect(attemptedWrites).toEqual([BEFORE, VERIFIED]);

      expect(failedWrites).toEqual(phases);

      expect(log.state.credentialsDisabled).toBe(true);

      expect(log.state.owned.sessions).toEqual([S1, S2]);

      expect(log.state.failure).toBe(expected[0]);

      for (const code of expected) {
        expect(log.state.diagnostics).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: "b3-credential-evidence-failure",
              code,
            }),
          ]),
        );
      }

      if (!phases.includes(VERIFIED)) {
        expect(readManifest().failure).toBe(expected[0]);
      } else {
        expect(readManifest().credentialsDisabled).toBe(false);
      }

      expectRetainedLock();
    },
  );

  const finalizerFailures = [
    {
      name: "solo finalizador",
      phases: [],
      expected: [codes.finalize],
    },
    {
      name: "registro previo y finalizador",
      phases: [BEFORE],
      expected: [codes.before, codes.finalize],
    },
    {
      name: "finalizador y ambos registros",
      phases: [BEFORE, FAILED],
      expected: [codes.before, codes.finalize, codes.after],
    },
  ];

  it.each(finalizerFailures)(
    "conserva los diagnósticos cuando falla $name",
    async ({ phases, expected }) => {
      const { log, finalize } = prepare();

      log.state.failure = "B3_PRIMARY_WORK_FAILURE";

      for (const phase of phases) {
        failPhases.add(phase);
      }

      finalize.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

      await expectSafeFailure(
        finalizeDraftWithEvidence(log, finalize),
        expected,
      );

      expect(finalize).toHaveBeenCalledTimes(1);

      expect(attemptedWrites).toEqual([BEFORE, FAILED]);

      expect(failedWrites).toEqual(phases);

      expect(log.state.credentialsDisabled).toBe(false);

      expect(log.state.failure).toBe("B3_PRIMARY_WORK_FAILURE");

      expect(log.state.owned.sessions).toEqual([S1, S2]);

      expectRetainedLock();
    },
  );

  const incompleteResults: {
    name: string;
    result: DraftCredentialOwnership;
  }[] = [
    {
      name: "usuario inexistente",
      result: {
        userPresent: false,
        sessionIds: [],
      },
    },
    {
      name: "usuario sin sesiones",
      result: {
        userPresent: true,
        sessionIds: [],
      },
    },
    {
      name: "una sesión",
      result: {
        userPresent: true,
        sessionIds: [S1],
      },
    },
    {
      name: "tres sesiones",
      result: {
        userPresent: true,
        sessionIds: [S1, S2, S3],
      },
    },
    {
      name: "dos sesiones diferentes",
      result: {
        userPresent: true,
        sessionIds: [S1, S3],
      },
    },
  ];

  it.each(incompleteResults)(
    "conserva evidencias sin aceptar un cierre con $name",
    async ({ result }) => {
      const { log, finalize } = prepare();

      finalize.mockResolvedValueOnce(result);

      await expectSafeFailure(finalizeDraftWithEvidence(log, finalize), [
        codes.mismatch,
      ]);

      expect(finalize).toHaveBeenCalledTimes(1);

      const manifest = readManifest();

      expect(manifest.credentialsDisabled).toBe(result.userPresent);

      expect(manifest.owned.sessions).toEqual(result.sessionIds);

      expect(manifest.failure).toBe(codes.mismatch);

      expectRetainedLock();
    },
  );
});
