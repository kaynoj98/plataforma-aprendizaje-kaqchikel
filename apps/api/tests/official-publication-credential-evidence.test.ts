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

import {
  finalizePublicationAdminWithEvidence,
  finalizePublicationAcademicWithEvidence,
} from "./official-publish/credential-evidence.js";

import type {
  PublicationAdminOwnership,
  AcademicCredentialOwnership,
} from "./official-publish/credential-ownership.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_PUBLICATION_EVIDENCE";

const STUDENT_1 = "11111111-1111-4111-8111-111111111111";

const STUDENT_2 = "22222222-2222-4222-8222-222222222222";

const SESSION_1 = "33333333-3333-4333-8333-333333333333";

const SESSION_2 = "44444444-4444-4444-8444-444444444444";

const FOREIGN_ID = "99999999-9999-4999-8999-999999999999";

const codes = {
  before: "OFFICIAL_PUBLICATION_BEFORE_FINALIZATION_SAVE_FAILED",

  finalize: "OFFICIAL_PUBLICATION_CREDENTIAL_FINALIZATION_FAILED",

  mismatch: "OFFICIAL_PUBLICATION_CREDENTIAL_EVIDENCE_MISMATCH",

  after: "OFFICIAL_PUBLICATION_FINALIZATION_RESULT_SAVE_FAILED",
} as const;

const groups = ["administrator", "academic"] as const;

type Group = (typeof groups)[number];

const phases = {
  administrator: {
    before: "c3-before-admin-credential-finalization",
    verified: "c3-admin-credential-finalization-verified",
    incomplete: "c3-admin-credential-finalization-incomplete",
    failed: "c3-admin-credential-finalization-failed",
  },

  academic: {
    before: "c5-before-academic-credential-finalization",
    verified: "c5-students-disabled-verified",
    incomplete: "c5-academic-credential-finalization-incomplete",
    failed: "c5-academic-credential-finalization-failed",
  },
} as const;

let root: string;

const failPhases = new Set<string>();
const attemptedWrites: string[] = [];
const failedWrites: string[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "kaqchikel-publication-evidence-"));

  failPhases.clear();
  attemptedWrites.length = 0;
  failedWrites.length = 0;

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
  const plan = makePlan(RUN_ID);

  const log = journal(plan, root);

  const expectedUsers = [plan.userId, STUDENT_1, STUDENT_2];

  const expectedSessions = Object.freeze([SESSION_1, SESSION_2]);

  const identity = Object.freeze({
    runId: RUN_ID,
    administratorId: plan.userId,

    studentIds: Object.freeze([STUDENT_1, STUDENT_2]),
  });

  log.state.owned.users = [...expectedUsers];

  log.state.owned.sessions = [...expectedSessions];

  log.save("c5-academic-fixtures-confirmed");

  attemptedWrites.length = 0;

  const admin = vi.fn(
    async (): Promise<PublicationAdminOwnership> => ({
      userPresent: true,
      sessionIds: [SESSION_1, SESSION_2],
    }),
  );

  const academic = vi.fn(
    async (): Promise<AcademicCredentialOwnership> => ({
      presentUserIds: [STUDENT_1, STUDENT_2],
    }),
  );

  const runAdmin = () =>
    finalizePublicationAdminWithEvidence(log, expectedSessions, admin);

  const runAcademic = () =>
    finalizePublicationAcademicWithEvidence(log, identity, academic);

  return {
    log,
    admin,
    academic,
    expectedUsers,
    expectedSessions,
    runAdmin,
    runAcademic,
  };
}

function prepareGroup(group: Group) {
  const fixture = prepare();

  return {
    ...fixture,

    run: group === "administrator" ? fixture.runAdmin : fixture.runAcademic,

    finalize: group === "administrator" ? fixture.admin : fixture.academic,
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

function expectLockRetained(): void {
  const manifest = readManifest();

  expect(readFileSync(join(root, "active-run.lock"), "utf8")).toBe(RUN_ID);

  expect(manifest.phases).not.toContain("retained-and-verified");

  expect(manifest.credentialsDisabled).toBe(false);

  expect(JSON.stringify(manifest)).not.toContain(PRIVATE_MARKER);
}

async function expectSafeFailure(
  operation: Promise<void>,

  expectedCodes: readonly string[],
): Promise<void> {
  const error: unknown = await operation.catch((failure: unknown) => failure);

  expect(error).toBeInstanceOf(AggregateError);

  if (!(error instanceof AggregateError)) {
    throw new Error("EXPECTED_PUBLICATION_EVIDENCE_AGGREGATE");
  }

  expect(error.message).toBe("OFFICIAL_PUBLICATION_CREDENTIAL_EVIDENCE_FAILED");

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
      showHidden: true,
      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

describe.each(groups)("Publicación - Evidencias de %s", (group) => {
  const selected = phases[group];

  it("registra el resultado sin certificar el cierre completo", async () => {
    const { run, finalize } = prepareGroup(group);

    await expect(run()).resolves.toBeUndefined();

    expect(finalize).toHaveBeenCalledTimes(1);

    expect(attemptedWrites).toEqual([selected.before, selected.verified]);

    const manifest = readManifest();

    expect(manifest.failure).toBeUndefined();

    expect(manifest.phase).toBe(selected.verified);

    if (group === "academic") {
      expect(manifest.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "c5-students-disabled",
            students: 2,
            ok: true,
          }),
        ]),
      );
    }

    expectLockRetained();
  });

  it("conserva un fallo principal existente", async () => {
    const { log, run, finalize } = prepareGroup(group);

    log.state.failure = "C5_PRIMARY_WORK_FAILURE";

    await run();

    expect(finalize).toHaveBeenCalledTimes(1);

    expect(readManifest().failure).toBe("C5_PRIMARY_WORK_FAILURE");

    expectLockRetained();
  });

  const failures: {
    name: string;
    writes: string[];
    finalizerFails: boolean;
    expected: string[];
  }[] = [
    {
      name: "guardado previo",
      writes: [selected.before],
      finalizerFails: false,
      expected: [codes.before],
    },
    {
      name: "guardado posterior",
      writes: [selected.verified],
      finalizerFails: false,
      expected: [codes.after],
    },
    {
      name: "ambos guardados",
      writes: [selected.before, selected.verified],
      finalizerFails: false,
      expected: [codes.before, codes.after],
    },
    {
      name: "finalizador",
      writes: [],
      finalizerFails: true,
      expected: [codes.finalize],
    },
    {
      name: "finalizador y ambos guardados",
      writes: [selected.before, selected.failed],
      finalizerFails: true,
      expected: [codes.before, codes.finalize, codes.after],
    },
  ];

  it.each(failures)(
    "conserva los fallos de $name sin reintentar",
    async ({ writes, finalizerFails, expected }) => {
      const { log, run, finalize } = prepareGroup(group);

      for (const phase of writes) {
        failPhases.add(phase);
      }

      if (finalizerFails) {
        finalize.mockRejectedValueOnce(new Error(PRIVATE_MARKER));
      }

      await expectSafeFailure(run(), expected);

      expect(finalize).toHaveBeenCalledTimes(1);

      const resultPhase = finalizerFails ? selected.failed : selected.verified;

      expect(attemptedWrites).toEqual([selected.before, resultPhase]);

      expect(failedWrites).toEqual(writes);

      expect(log.state.failure).toBe(expected[0]);

      for (const code of expected) {
        expect(log.state.diagnostics).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: "publication-credential-evidence-failure",
              group,
              code,
            }),
          ]),
        );
      }

      if (!writes.includes(resultPhase)) {
        expect(readManifest().failure).toBe(expected[0]);
      } else {
        expect(readManifest().phases).not.toContain(resultPhase);
      }

      expectLockRetained();
    },
  );
});

describe("Publicación - Consistencia de las evidencias", () => {
  const adminResults: PublicationAdminOwnership[] = [
    {
      userPresent: false,
      sessionIds: [],
    },
    {
      userPresent: true,
      sessionIds: [],
    },
    {
      userPresent: true,
      sessionIds: [SESSION_1],
    },
    {
      userPresent: true,
      sessionIds: [SESSION_1, SESSION_2, FOREIGN_ID],
    },
    {
      userPresent: true,
      sessionIds: [SESSION_1, FOREIGN_ID],
    },
  ];

  it.each(adminResults)(
    "rechaza evidencia administrativa incompleta: %j",
    async (result) => {
      const { admin, runAdmin } = prepare();

      admin.mockResolvedValueOnce(result);

      await expectSafeFailure(runAdmin(), [codes.mismatch]);

      expect(admin).toHaveBeenCalledTimes(1);

      const manifest = readManifest();

      expect(manifest.owned.sessions).toEqual(result.sessionIds);

      expect(manifest.phase).toBe(phases.administrator.incomplete);

      expect(manifest.failure).toBe(codes.mismatch);

      expectLockRetained();
    },
  );

  const academicResults: AcademicCredentialOwnership[] = [
    {
      presentUserIds: [],
    },
    {
      presentUserIds: [STUDENT_1],
    },
    {
      presentUserIds: [STUDENT_1, FOREIGN_ID],
    },
  ];

  it.each(academicResults)(
    "rechaza evidencia académica incompleta: %j",
    async (result) => {
      const { academic, runAcademic, expectedUsers } = prepare();

      academic.mockResolvedValueOnce(result);

      await expectSafeFailure(runAcademic(), [codes.mismatch]);

      const manifest = readManifest();

      expect(manifest.owned.users).toEqual(expectedUsers);

      expect(manifest.phase).toBe(phases.academic.incomplete);

      expect(manifest.diagnostics).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "c5-students-disabled",
            ok: true,
          }),
        ]),
      );

      expectLockRetained();
    },
  );

  it("detecta sesiones sustituidas en el manifiesto sin impedir su finalización", async () => {
    const { log, admin, runAdmin, expectedSessions } = prepare();

    log.state.owned.sessions = [SESSION_1, FOREIGN_ID];

    await expectSafeFailure(runAdmin(), [codes.mismatch]);

    expect(admin).toHaveBeenCalledTimes(1);

    expect(readManifest().owned.sessions).toEqual(expectedSessions);

    expectLockRetained();
  });

  it("detecta estudiantes sustituidos en el manifiesto sin autorizar escrituras adicionales", async () => {
    const { log, academic, runAcademic, expectedUsers } = prepare();

    const changedUsers = [expectedUsers[0]!, STUDENT_1, FOREIGN_ID];

    log.state.owned.users = [...changedUsers];

    await expectSafeFailure(runAcademic(), [codes.mismatch]);

    expect(academic).toHaveBeenCalledTimes(1);

    expect(readManifest().owned.users).toEqual(changedUsers);

    expectLockRetained();
  });

  it("conserva la evidencia académica aunque haya fallado el administrador", async () => {
    const { admin, academic, runAdmin, runAcademic } = prepare();

    admin.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    await expectSafeFailure(runAdmin(), [codes.finalize]);

    await expect(runAcademic()).resolves.toBeUndefined();

    expect(admin).toHaveBeenCalledTimes(1);

    expect(academic).toHaveBeenCalledTimes(1);

    const manifest = readManifest();

    expect(manifest.failure).toBe(codes.finalize);

    expect(manifest.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "c5-students-disabled",
          ok: true,
        }),
      ]),
    );

    expectLockRetained();
  });
});
