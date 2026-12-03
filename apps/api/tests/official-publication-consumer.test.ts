import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Journal } from "./official-draft/plan.js";

import type { PublicationRunMode } from "./official-publish/authorization.js";

const fake = vi.hoisted(() => ({
  authorize: vi.fn(),

  checked: vi.fn(),
  observe: vi.fn(),
  inventory: vi.fn(),
  query: vi.fn(),

  disconnect: vi.fn(),

  hash: vi.fn(),

  login: vi.fn(),

  administrator: vi.fn(),
  academic: vi.fn(),

  archive: vi.fn(),
  publication: vi.fn(),
}));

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
    $disconnect: fake.disconnect,
  },
}));

vi.mock("argon2", () => ({
  default: {
    argon2id: 2,

    hash: fake.hash,
  },
}));

vi.mock("./official-publish/authorization.js", () => ({
  authorizeRun: fake.authorize,
}));

vi.mock("./official-publish/database.js", () => ({
  checked: fake.checked,

  observe: fake.observe,

  inventory: fake.inventory,
}));

vi.mock(
  "./official-publish/credential-finalization.js",

  () => ({
    finalizePublicationAdministrator: fake.administrator,

    finalizePublicationAcademicUsers: fake.academic,
  }),
);

vi.mock("./official-publish/scenarios.js", () => ({
  publicationScenarios: fake.publication,
}));

vi.mock(
  "./official-publish/archive-scenarios.js",

  () => ({
    archiveScenarios: fake.archive,
  }),
);

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();

  return {
    ...actual,

    writeFileSync: vi.fn(actual.writeFileSync),
  };
});

vi.mock("../src/app.js", async () => {
  const { default: express } = await import("express");

  const app = express();

  app.post(
    "/api/v1/auth/login",

    (req, res) => {
      fake.login(req.get("user-agent"));

      const number = fake.login.mock.calls.length;

      res.setHeader(
        "Set-Cookie",

        `kaqchikel_session=synthetic-${number}; HttpOnly; SameSite=Lax; Path=/`,
      );

      res.json({
        success: true,
      });
    },
  );

  app.post(
    "/api/v1/admin/courses/:courseId/assessments",

    (req, res) => {
      res.status(201).json({
        success: true,

        data: {
          id: "11111111-1111-4111-8111-111111111111",

          draftVersionId: "22222222-2222-4222-8222-222222222222",

          status: "DRAFT",

          revision: 1,

          publishedVersionId: null,

          courseId: req.params.courseId,

          levelId: req.body.levelId,

          unitId: req.body.unitId,
        },
      });
    },
  );

  return { app };
});

import { runPublicationExecution } from "./official-publish/http-execution.js";

import { prepareAcademic } from "./official-publish/archive-academic.js";

import { archiveScenarios } from "./official-publish/archive-scenarios.js";

import type { AcademicCredentialIdentity } from "./official-publish/credential-ownership.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const SESSION_IDS = [
  "33333333-3333-4333-8333-333333333333",

  "44444444-4444-4444-8444-444444444444",
];

const FOREIGN_ID = "99999999-9999-4999-8999-999999999999";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_PUBLICATION_CONSUMER";

let root: string;

let originalConsoleError: typeof console.error;

let academicIdentity: AcademicCredentialIdentity | undefined;

const failPhases = new Set<string>();

const attemptedWrites: string[] = [];

const failedWrites: string[] = [];

const events: string[] = [];

function selectMode(mode: PublicationRunMode): void {
  fake.authorize.mockReturnValue({
    mode,
    runId: RUN_ID,
  });
}

function readManifest(): Journal["state"] {
  return JSON.parse(
    readFileSync(
      join(root, RUN_ID, "manifest.json"),

      "utf8",
    ),
  ) as Journal["state"];
}

beforeEach(async () => {
  vi.resetAllMocks();

  root = mkdtempSync(join(tmpdir(), "kaqchikel-publication-consumer-"));

  originalConsoleError = console.error;

  academicIdentity = undefined;

  failPhases.clear();
  attemptedWrites.length = 0;
  failedWrites.length = 0;
  events.length = 0;

  selectMode("C5");

  fake.hash.mockResolvedValue("synthetic-hash");

  fake.checked.mockResolvedValue(undefined);

  fake.inventory.mockResolvedValue({});

  fake.observe.mockImplementation(
    async (
      action: (client: { query: typeof fake.query }) => Promise<unknown>,
    ) =>
      action({
        query: fake.query,
      }),
  );

  fake.query.mockImplementation(
    async (
      sql: string,

      parameters: unknown[] = [],
    ) => {
      if (sql.includes("FROM sessions")) {
        return {
          rows: SESSION_IDS.map((id, index) => ({
            id,

            userId: parameters[0],

            userAgent: fake.login.mock.calls[index]?.[0],

            active: true,
          })),
        };
      }

      if (sql.includes("SELECT id FROM courses")) {
        return {
          rowCount: 0,

          rows: [],
        };
      }

      if (sql.includes("a.author_id")) {
        return {
          rows: [{ valid: true }],
        };
      }

      if (sql.includes("a.published_version_id AS version")) {
        return {
          rows: [
            {
              version: "55555555-5555-4555-8555-555555555555",

              question: "66666666-6666-4666-8666-666666666666",

              option: "77777777-7777-4777-8777-777777777777",
            },
          ],
        };
      }

      if (sql.includes("SELECT count(*)=2 FROM assessment_attempts")) {
        return {
          rows: [{ valid: true }],
        };
      }

      if (sql.includes("FROM audit_logs")) {
        return {
          rows: [
            {
              id: "88888888-8888-4888-8888-888888888888",
            },
          ],
        };
      }

      throw new Error("UNEXPECTED_SIMULATED_SQL");
    },
  );

  fake.disconnect.mockImplementation(async () => {
    events.push("disconnect");
  });

  fake.administrator.mockImplementation(async () => {
    events.push("administrator");

    return {
      userPresent: true,

      sessionIds: SESSION_IDS.slice(0, fake.login.mock.calls.length),
    };
  });

  fake.academic.mockImplementation(
    async (identity: AcademicCredentialIdentity) => {
      events.push("academic");

      return {
        presentUserIds: [...identity.studentIds],
      };
    },
  );

  fake.publication.mockRejectedValue(new Error(PRIVATE_MARKER));

  // Ejecutar la preparación académica real,
  // pero no los escenarios de archivado real.

  vi.mocked(archiveScenarios).mockImplementation(
    async (
      _first,
      _second,
      plan,
      log,
      _fixtures,
      identity,
      onFixtureAttempt,
    ) => {
      if (!identity) {
        throw new Error("TEST_ACADEMIC_PLAN_MISSING");
      }

      academicIdentity = identity;

      await prepareAcademic(
        log.state.owned.assessments![0]!,

        plan.courseId,

        plan.userId,

        log,

        identity,

        onFixtureAttempt,
      );

      throw new Error(PRIVATE_MARKER);
    },
  );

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

  rmSync(root, {
    recursive: true,
    force: true,
  });

  rmSync(root + ".maintenance.lock", {
    force: true,
  });
});

async function expectFailure(
  mode: PublicationRunMode = "C5",
): Promise<Journal["state"]> {
  const error: unknown = await runPublicationExecution(root).catch(
    (failure: unknown) => failure,
  );

  expect(error).toBeInstanceOf(Error);

  if (!(error instanceof Error)) {
    throw new Error("EXPECTED_PUBLICATION_FAILURE");
  }

  expect(error.message).toBe(
    `OFFICIAL_${mode}_FAILED_REVIEW_MANIFEST_NO_RETRY`,
  );

  expect(
    inspect(error, {
      showHidden: true,

      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);

  const manifest = readManifest();

  expect(manifest.failure).toBeTruthy();

  expect(manifest.phase).toBe(
    mode.toLowerCase() + "-manual-reconciliation-required",
  );

  expect(manifest.phases).not.toContain("retained-and-verified");

  expect(attemptedWrites).not.toContain("retained-and-verified");

  expect(
    readFileSync(
      join(root, "active-run.lock"),

      "utf8",
    ),
  ).toBe(RUN_ID);

  expect(fake.disconnect).toHaveBeenCalledTimes(1);

  expect(console.error).toBe(originalConsoleError);

  expect(JSON.stringify(manifest)).not.toContain(PRIVATE_MARKER);

  return manifest;
}

function expectAcademicFinalization(): void {
  expect(academicIdentity).toBeDefined();

  expect(fake.academic).toHaveBeenCalledExactlyOnceWith(academicIdentity);

  expect(Object.isFrozen(academicIdentity)).toBe(true);

  expect(Object.isFrozen(academicIdentity!.studentIds)).toBe(true);
}

describe("C3-C5 - Consumidor con infraestructura simulada", () => {
  it.each(["C3", "C4", "C5"] as const)(
    "no inicia fixtures de %s si falla su registro obligatorio",

    async (mode) => {
      selectMode(mode);

      failPhases.add("c3-before-fixtures");

      const manifest = await expectFailure(mode);

      expect(fake.checked).not.toHaveBeenCalled();

      expect(fake.administrator).not.toHaveBeenCalled();

      expect(fake.academic).not.toHaveBeenCalled();

      expect(fake.login).not.toHaveBeenCalled();

      expect(manifest.credentialsDisabled).toBe(false);

      expect(events).toEqual(["disconnect"]);
    },
  );

  it("intenta finalizar al administrador si falla la transacción inicial", async () => {
    fake.checked.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const manifest = await expectFailure();

    expect(fake.checked).toHaveBeenCalledTimes(1);

    expect(fake.administrator).toHaveBeenCalledExactlyOnceWith({
      mode: "C5",

      runId: RUN_ID,

      userId: manifest.owned.users![0],
    });

    expect(fake.academic).not.toHaveBeenCalled();

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it.each(["C3", "C4"] as const)(
    "verifica los marcadores de %s y finaliza solo al administrador",

    async (mode) => {
      selectMode(mode);

      failPhases.add("c3-before-assessment-create");

      const manifest = await expectFailure(mode);

      expect(fake.login.mock.calls).toEqual([
        [`official-${mode.toLowerCase()}:${RUN_ID}`],

        [`official-${mode.toLowerCase()}:${RUN_ID}`],
      ]);

      expect(manifest.owned.sessions).toEqual(SESSION_IDS);

      expect(fake.administrator).toHaveBeenCalledTimes(1);

      expect(fake.academic).not.toHaveBeenCalled();

      expect(manifest.credentialsDisabled).toBe(true);

      expect(events).toEqual(["administrator", "disconnect"]);
    },
  );

  it("no intenta desactivar estudiantes si falla su registro obligatorio", async () => {
    failPhases.add("c5-before-academic-fixtures");

    const manifest = await expectFailure();

    expect(academicIdentity).toBeDefined();

    expect(fake.checked).toHaveBeenCalledTimes(1);

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expect(fake.academic).not.toHaveBeenCalled();

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it("no intenta desactivar estudiantes si falla el hash académico", async () => {
    fake.hash
      .mockResolvedValueOnce("synthetic-admin-hash")
      .mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const manifest = await expectFailure();

    expect(manifest.phases).toContain("c5-before-academic-fixtures");

    expect(fake.checked).toHaveBeenCalledTimes(1);

    expect(fake.academic).not.toHaveBeenCalled();

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it("intenta finalizar ambos grupos si falla la transacción académica", async () => {
    fake.checked
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    fake.academic.mockResolvedValueOnce({
      presentUserIds: [],
    });

    const manifest = await expectFailure();

    expect(fake.checked).toHaveBeenCalledTimes(2);

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it("finaliza los dos grupos después de un fallo posterior a los fixtures académicos", async () => {
    const manifest = await expectFailure();

    expect(fake.checked).toHaveBeenCalledTimes(2);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(true);

    expect(manifest.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "c5-students-disabled",

          students: 2,

          ok: true,
        }),
      ]),
    );

    expect(events).toEqual(["administrator", "academic", "disconnect"]);
  });

  it("intenta finalizar estudiantes aunque falle el administrador", async () => {
    fake.administrator.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const manifest = await expectFailure();

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(false);

    expect(manifest.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "c5-students-disabled",

          ok: true,
        }),
      ]),
    );
  });

  it("no certifica todas las credenciales si falla la finalización académica", async () => {
    fake.academic.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const manifest = await expectFailure();

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it("intenta finalizar ambos grupos cuando fallan los guardados de errores y evidencias", async () => {
    const phases = [
      "c3-failed-at-archive-scenarios",

      "c3-before-admin-credential-finalization",

      "c5-before-academic-credential-finalization",
    ];

    for (const phase of phases) {
      failPhases.add(phase);
    }

    const manifest = await expectFailure();

    expect(failedWrites).toEqual(phases);

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(false);

    expect(manifest.failure).toBe("C5_UNCLASSIFIED_FAILURE");
  });

  it("conserva las evidencias y restaura la consola si falla la desconexión", async () => {
    fake.disconnect.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const manifest = await expectFailure();

    expect(fake.administrator).toHaveBeenCalledTimes(1);

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(true);

    expect(manifest.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "OFFICIAL_PUBLICATION_FINALIZATION_OR_CLEANUP_FAILED",
        }),
      ]),
    );
  });

  it("utiliza identidades reservadas aunque se sustituyan estudiantes en el manifiesto", async () => {
    vi.mocked(archiveScenarios).mockImplementationOnce(
      async (
        _first,
        _second,
        plan,
        log,
        _fixtures,
        identity,
        onFixtureAttempt,
      ) => {
        if (!identity) {
          throw new Error("TEST_ACADEMIC_PLAN_MISSING");
        }

        academicIdentity = identity;

        await prepareAcademic(
          log.state.owned.assessments![0]!,

          plan.courseId,

          plan.userId,

          log,

          identity,

          onFixtureAttempt,
        );

        log.state.owned.users = [
          plan.userId,

          identity.studentIds[0]!,

          FOREIGN_ID,
        ];

        throw new Error(PRIVATE_MARKER);
      },
    );

    const manifest = await expectFailure();

    expectAcademicFinalization();

    expect(academicIdentity!.studentIds).not.toContain(FOREIGN_ID);

    expect(manifest.owned.users).toContain(FOREIGN_ID);

    expect(manifest.credentialsDisabled).toBe(false);
  });

  it("no acepta el cierre si únicamente se verificaron las credenciales", async () => {
    vi.mocked(archiveScenarios).mockImplementationOnce(
      async (
        _first,
        _second,
        plan,
        log,
        _fixtures,
        identity,
        onFixtureAttempt,
      ) => {
        if (!identity) {
          throw new Error("TEST_ACADEMIC_PLAN_MISSING");
        }

        academicIdentity = identity;

        await prepareAcademic(
          log.state.owned.assessments![0]!,

          plan.courseId,

          plan.userId,

          log,

          identity,

          onFixtureAttempt,
        );

        // No proporcionar evidencias de
        // archivado, rollback o concurrencia.
      },
    );

    const manifest = await expectFailure();

    expectAcademicFinalization();

    expect(manifest.credentialsDisabled).toBe(true);

    expect(manifest.failure).toBe("OFFICIAL_C3_INCOMPLETE_EVIDENCE");

    expect(manifest.phases).toContain("c3-ready-for-final-inventory-check");
  });

  it("conserva el fallo temprano y el de desconexión sin reintentar", async () => {
    const primary = new Error("TEST_AUTHORIZATION_REJECTED");

    fake.authorize.mockImplementationOnce(() => {
      throw primary;
    });

    fake.disconnect.mockRejectedValueOnce(new Error(PRIVATE_MARKER));

    const error: unknown = await runPublicationExecution(root).catch(
      (failure: unknown) => failure,
    );

    expect(error).toBeInstanceOf(AggregateError);

    if (!(error instanceof AggregateError)) {
      throw new Error("EXPECTED_CLEANUP_AGGREGATE");
    }

    expect(error.cause).toBe(primary);

    expect(error.errors).toEqual([
      primary,

      expect.objectContaining({
        message: "OFFICIAL_PUBLICATION_CLIENT_CLOSE_FAILED",
      }),
    ]);

    expect(
      inspect(error, {
        showHidden: true,

        depth: 10,
      }),
    ).not.toContain(PRIVATE_MARKER);

    expect(fake.disconnect).toHaveBeenCalledTimes(1);

    expect(fake.checked).not.toHaveBeenCalled();

    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
  });
});
