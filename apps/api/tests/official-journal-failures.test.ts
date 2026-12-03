import { randomUUID } from "node:crypto";

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../src/lib/prisma.js", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Prisma no permitido.",
  );
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.",
  );
});

vi.mock("node:fs", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("node:fs")>();

  return {
    ...actual,
    writeFileSync: vi.fn(actual.writeFileSync),
    renameSync: vi.fn(actual.renameSync),
    unlinkSync: vi.fn(actual.unlinkSync),
  };
});

import {
  journal,
  makePlan,
} from "./official-draft/plan.js";

const PRIVATE_MARKER =
  "SYNTHETIC_PRIVATE_FILESYSTEM_FAILURE";

let root: string;

beforeEach(() => {
  root = mkdtempSync(
    join(tmpdir(), "kaqchikel-journal-test-"),
  );
});

afterEach(() => {
  vi.mocked(writeFileSync).mockReset();
  vi.mocked(renameSync).mockReset();
  vi.mocked(unlinkSync).mockReset();

  rmSync(root, {
    recursive: true,
    force: true,
  });
});

function prepareJournal() {
  const runId = randomUUID();

  const log = journal(
    makePlan(runId),
    root,
  );

  const manifestPath = join(
    root,
    runId,
    "manifest.json",
  );

  const lockPath = join(
    root,
    "active-run.lock",
  );

  return {
    runId,
    log,
    manifestPath,
    lockPath,
  };
}

describe("Consistencia y seguridad del manifiesto oficial", () => {
  it("guarda las fases correctamente y libera el bloqueo propio al cerrar", () => {
    const {
      runId,
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    log.save("before-fixtures");

    expect(log.state.phase).toBe(
      "before-fixtures",
    );

    expect(
      JSON.parse(
        readFileSync(manifestPath, "utf8"),
      ).phase,
    ).toBe("before-fixtures");

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(runId);

    log.save("retained-and-verified");

    expect(log.state.phase).toBe(
      "retained-and-verified",
    );

    expect(
      JSON.parse(
        readFileSync(manifestPath, "utf8"),
      ).phase,
    ).toBe("retained-and-verified");

    expect(existsSync(lockPath)).toBe(false);
  });

  it("preserva la fase anterior cuando falla la escritura temporal", () => {
    const {
      runId,
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    const previousManifest = readFileSync(
      manifestPath,
      "utf8",
    );

    const previousPhase = log.state.phase;

    const previousPhases = [
      ...log.state.phases,
    ];

    vi.mocked(writeFileSync)
      .mockImplementationOnce(() => {
        throw new Error(PRIVATE_MARKER);
      });

    expect(() => {
      log.save("before-fixtures");
    }).toThrow(PRIVATE_MARKER);

    expect(log.state.phase).toBe(
      previousPhase,
    );

    expect(log.state.phases).toEqual(
      previousPhases,
    );

    expect(
      readFileSync(manifestPath, "utf8"),
    ).toBe(previousManifest);

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(runId);
  });

  it("preserva el manifiesto anterior cuando falla el renombrado", () => {
    const {
      runId,
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    const previousManifest = readFileSync(
      manifestPath,
      "utf8",
    );

    const previousPhase = log.state.phase;

    const previousPhases = [
      ...log.state.phases,
    ];

    vi.mocked(renameSync)
      .mockImplementationOnce(() => {
        throw new Error(PRIVATE_MARKER);
      });

    expect(() => {
      log.save("before-fixtures");
    }).toThrow(PRIVATE_MARKER);

    expect(log.state.phase).toBe(
      previousPhase,
    );

    expect(log.state.phases).toEqual(
      previousPhases,
    );

    expect(
      readFileSync(manifestPath, "utf8"),
    ).toBe(previousManifest);

    expect(
      existsSync(manifestPath + ".tmp"),
    ).toBe(true);

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(runId);
  });

  it("rechaza el cierre cuando el bloqueo pertenece a otra ejecución", () => {
    const {
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    const previousManifest = readFileSync(
      manifestPath,
      "utf8",
    );

    const previousPhase = log.state.phase;

    const replacementOwner = randomUUID();

    writeFileSync(
      lockPath,
      replacementOwner,
      "utf8",
    );

    expect(() => {
      log.save("retained-and-verified");
    }).toThrow(
      "OFFICIAL_B3_ACTIVE_LOCK_OWNERSHIP_CHANGED",
    );

    expect(log.state.phase).toBe(
      previousPhase,
    );

    expect(
      readFileSync(manifestPath, "utf8"),
    ).toBe(previousManifest);

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(replacementOwner);
  });

  it("rechaza el cierre antes de guardar si falta el bloqueo activo", () => {
    const {
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    const previousManifest = readFileSync(
      manifestPath,
      "utf8",
    );

    const previousPhase = log.state.phase;

    unlinkSync(lockPath);

    expect(() => {
      log.save("retained-and-verified");
    }).toThrow(
      "OFFICIAL_B3_ACTIVE_LOCK_UNAVAILABLE",
    );

    expect(log.state.phase).toBe(
      previousPhase,
    );

    expect(
      readFileSync(manifestPath, "utf8"),
    ).toBe(previousManifest);
  });

  it("conserva el manifiesto guardado y el bloqueo si falla su liberación", () => {
    const {
      runId,
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    vi.mocked(unlinkSync)
      .mockImplementationOnce(() => {
        throw new Error(PRIVATE_MARKER);
      });

    expect(() => {
      log.save("retained-and-verified");
    }).toThrow(PRIVATE_MARKER);

    expect(log.state.phase).toBe(
      "retained-and-verified",
    );

    expect(
      JSON.parse(
        readFileSync(manifestPath, "utf8"),
      ).phase,
    ).toBe("retained-and-verified");

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(runId);
  });

  it("no elimina un bloqueo sustituido después de guardar el manifiesto", async () => {
    const {
      log,
      manifestPath,
      lockPath,
    } = prepareJournal();

    const actualFs =
      await vi.importActual<
        typeof import("node:fs")
      >("node:fs");

    const replacementOwner = randomUUID();

    vi.mocked(renameSync)
      .mockImplementationOnce(
        (source, destination) => {
          actualFs.renameSync(
            source,
            destination,
          );

          actualFs.writeFileSync(
            lockPath,
            replacementOwner,
            "utf8",
          );
        },
      );

    expect(() => {
      log.save("retained-and-verified");
    }).toThrow(
      "OFFICIAL_B3_ACTIVE_LOCK_OWNERSHIP_CHANGED",
    );

    expect(
      readFileSync(lockPath, "utf8"),
    ).toBe(replacementOwner);

    expect(
      JSON.parse(
        readFileSync(manifestPath, "utf8"),
      ).phase,
    ).toBe("retained-and-verified");
  });
});