import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Fixtures } from "./official-attempt/fixtures.js";
import type { Inventory, Journal } from "./official-draft/plan.js";
import { makeFixtures } from "./official-attempt/fixtures.js";
import { makePlan } from "./official-draft/plan.js";

const mocks = vi.hoisted(() => ({
  runId: "",
  prepare: vi.fn(),
  finalize: vi.fn(),
  observe: vi.fn(),
  inventory: vi.fn(),
}));

vi.mock("./official-attempt/authorization.js", () => ({
  authorizeRun: () => ({
    runId: mocks.runId,
  }),
}));

vi.mock("./official-attempt/database.js", () => ({
  observe: mocks.observe,

  inventory: mocks.inventory,
}));

vi.mock("./official-attempt/prepare.js", () => ({
  prepare: mocks.prepare,
}));

vi.mock("./official-attempt/finalization.js", () => ({
  finalize: mocks.finalize,
}));

vi.mock("pg", () => ({
  Client: class {
    constructor() {
      throw new Error("TEST_ISOLATION_VIOLATION");
    }
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {},
}));

import {
  withAttemptRun,
  AttemptWorkGate,
} from "./official-attempt/execution.js";

describe("D2 - Coordinador de ejecución", () => {
  let parent: string;

  let root: string;

  let baseline: Inventory;

  const client = {
    query: vi.fn(),
  };

  function manifest() {
    return JSON.parse(
      readFileSync(
        join(root, mocks.runId, "manifest.json"),

        "utf8",
      ),
    ) as Journal["state"];
  }

  function plannedRows(f: Fixtures) {
    return f.assessments
      .filter((a) => a.label !== "rollback")
      .map((a) => ({
        id: randomUUID(),

        courseId: f.courseId,

        assessmentId: a.id,

        versionId: a.versionId,

        enrollmentId: f.enrollments[0]!.id,

        requestId: a.requestIds[0]!,

        number: 1,

        revision: a.label === "expiration" ? 2 : 1,

        state: a.label === "expiration" ? "EXPIRED" : "OPEN",
      }));
  }

  beforeEach(() => {
    vi.resetAllMocks();

    mocks.runId = randomUUID();

    parent = mkdtempSync(join(tmpdir(), "kaqchikel-d2-test-"));

    root = join(parent, "runs");

    const template = makeFixtures(makePlan(randomUUID()));

    baseline = Object.fromEntries(
      [...Object.keys(template.owned), "assessment_attempts"].map((table) => [
        table,

        {
          count: 10,

          hash: "synthetic-baseline-" + table,
        },
      ]),
    );

    mocks.inventory
      .mockResolvedValueOnce(baseline)
      .mockResolvedValueOnce(baseline);

    client.query.mockResolvedValue({
      rows: [],
    });

    mocks.observe.mockImplementation(
      async (work: (dbClient: Client) => Promise<unknown>) =>
        work(client as unknown as Client),
    );

    mocks.prepare.mockImplementation(
      async (
        f: Fixtures,

        _log: Journal,

        onFixtureAttempt: () => void,
      ) => {
        onFixtureAttempt();

        return new Map([
          [f.student.id, "synthetic-token-student"],

          [f.secondStudent.id, "synthetic-token-second"],
        ]);
      },
    );

    mocks.finalize.mockResolvedValue({
      users: 3,

      sessions: 2,

      complete: true,
    });
  });

  afterEach(() => {
    rmSync(parent, {
      recursive: true,

      force: true,
    });
  });

  function successWork(f: Fixtures) {
    client.query.mockResolvedValue({
      rows: plannedRows(f),
    });

    const final = Object.fromEntries(
      Object.entries(baseline).map(([table, value]) => [
        table,

        {
          count:
            value.count +
            (table === "assessment_attempts"
              ? 4
              : (f.owned[table]?.length ?? 0)),

          hash: "synthetic-final-" + table,
        },
      ]),
    );

    mocks.inventory
      .mockResolvedValueOnce(final)
      .mockResolvedValueOnce(baseline);

    return Promise.resolve({
      rollback: true,

      raceVerified: true,
    });
  }

  it("certifica 43 filas propias después de finalizar credenciales y desconectar", async () => {
    const disconnect = vi.fn(async () => {
      expect(manifest().phase).not.toBe("retained-and-verified");

      expect(existsSync(join(root, "active-run.lock"))).toBe(true);
    });

    await withAttemptRun(
      successWork,

      disconnect,

      root,
    );

    const result = manifest();

    expect(result.phase).toBe("retained-and-verified");

    expect(Object.values(result.owned).flat()).toHaveLength(43);

    expect(result.credentialsDisabled).toBe(true);

    expect(result.persistence).toBe(true);

    expect(result.rollback).toBe(true);

    expect(result.raceVerified).toBe(true);

    expect(mocks.finalize).toHaveBeenCalledTimes(1);

    expect(disconnect).toHaveBeenCalledTimes(1);

    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
  });

  it("finaliza credenciales y conserva el bloqueo cuando fallan los escenarios", async () => {
    const disconnect = vi.fn();

    await expect(
      withAttemptRun(
        async (f) => {
          client.query.mockResolvedValue({
            rows: plannedRows(f).slice(0, 1),
          });

          throw new Error("SYNTHETIC_PRIVATE_HTTP_FAILURE");
        },

        disconnect,

        root,
      ),
    ).rejects.toThrow("OFFICIAL_D2_FAILED_REVIEW_MANIFEST_NO_RETRY");

    const result = manifest();

    expect(result.failure).toBe("D2_FAILED_WORK");

    expect(result.phase).toBe("d2-manual-reconciliation-required");

    expect(result.owned.assessment_attempts).toHaveLength(1);

    expect(mocks.finalize).toHaveBeenCalledTimes(1);

    expect(disconnect).toHaveBeenCalledTimes(1);

    expect(existsSync(join(root, "active-run.lock"))).toBe(true);

    expect(JSON.stringify(result)).not.toContain(
      "SYNTHETIC_PRIVATE_HTTP_FAILURE",
    );
  });

  it("rechaza intentos que no pertenecen a la inscripción reservada", async () => {
    const disconnect = vi.fn();

    await expect(
      withAttemptRun(
        async (f) => {
          const rows = plannedRows(f);

          rows[0]!.enrollmentId = randomUUID();

          client.query.mockResolvedValue({
            rows,
          });

          return {
            rollback: true,

            raceVerified: true,
          };
        },

        disconnect,

        root,
      ),
    ).rejects.toThrow("OFFICIAL_D2_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(manifest().failure).toBe("D2_FINAL_OBSERVATION_FAILED");

    expect(manifest().persistence).toBe(false);

    expect(mocks.finalize).toHaveBeenCalledTimes(1);

    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("impide el cierre exitoso si falla la desconexión", async () => {
    const disconnect = vi.fn(async () => {
      throw new Error("SYNTHETIC_PRIVATE_DISCONNECT");
    });

    await expect(
      withAttemptRun(
        successWork,

        disconnect,

        root,
      ),
    ).rejects.toThrow("OFFICIAL_D2_FAILED_REVIEW_MANIFEST_NO_RETRY");

    const result = manifest();

    expect(result.failure).toBe("D2_FAILED_CLEANUP");

    expect(result.credentialsDisabled).toBe(true);

    expect(result.phases).not.toContain("retained-and-verified");

    expect(disconnect).toHaveBeenCalledTimes(1);

    expect(existsSync(join(root, "active-run.lock"))).toBe(true);
  });
});

describe("D2 - Control de operaciones HTTP pendientes", () => {
  it("conserva el resultado original del servicio", async () => {
    const gate = new AttemptWorkGate();

    const result = {
      outcome: "CREATED",
    };

    await expect(gate.run(async () => result)).resolves.toBe(result);

    await gate.close();
  });

  it("espera operaciones pendientes y rechaza nuevas operaciones", async () => {
    const gate = new AttemptWorkGate();

    let release!: () => void;

    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });

    const operation = gate.run(() => waiting);

    let closed = false;

    const closing = gate.close().then(() => {
      closed = true;
    });

    const lateWork = vi.fn();

    await expect(gate.run(lateWork)).rejects.toThrow("D2_HTTP_WORK_CLOSED");

    expect(lateWork).not.toHaveBeenCalled();

    expect(closed).toBe(false);

    release();

    await operation;

    await closing;

    expect(closed).toBe(true);
  });

  it("completa el cierre aunque una operación pendiente falle", async () => {
    const gate = new AttemptWorkGate();

    const operation = gate.run(async () => {
      throw new Error("SYNTHETIC_SERVICE_FAILURE");
    });

    const assertion = expect(operation).rejects.toThrow(
      "SYNTHETIC_SERVICE_FAILURE",
    );

    await expect(gate.close()).resolves.toBeUndefined();

    await assertion;
  });
});
