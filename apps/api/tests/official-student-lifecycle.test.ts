import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Journal } from "./official-draft/plan.js";
import { withStudentHttpCleanup } from "./official-student/http-cleanup.js";
import { withStudentHttpLifecycle } from "./official-student/http-cleanup.js";

const io = vi.hoisted(() => ({
  observe: vi.fn(),
  inventory: vi.fn(),
  runId: "",
}));

vi.mock("./official-student/authorization.js", () => ({
  authorizeRun: () => ({ runId: io.runId, url: "not-a-connection" }),
}));
vi.mock("./official-student/database.js", () => ({
  observe: io.observe,
  inventory: io.inventory,
}));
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

import { withStudentRun, evidence } from "./official-student/execution.js";
import { makeFixtures, type Fixtures } from "./official-student/fixtures.js";

let directory: string,
  root: string,
  rows: Fixtures | undefined,
  committed: boolean,
  changedHistory: boolean;
beforeEach(() => {
  vi.resetAllMocks();
  io.runId = randomUUID();
  directory = mkdtempSync(join(tmpdir(), "kaq-d1-"));
  root = join(directory, "journal");
  committed = false;
  changedHistory = false;
  io.observe.mockImplementation((work) => work({}));
  io.inventory.mockImplementation((_client, owned) =>
    Object.fromEntries(
      Object.keys(rows!.owned)
        .sort()
        .map((table) => [
          table,
          {
            count: 2 + (!owned && committed ? rows!.owned[table]!.length : 0),
            hash:
              owned && committed && changedHistory
                ? "unexpected"
                : "historical",
          },
        ]),
    ),
  );
});
afterEach(() => {
  const resolved = resolve(directory),
    prefix = resolve(tmpdir()) + "\\";
  if (!resolved.startsWith(prefix) || !resolved.includes("kaq-d1-"))
    throw new Error("Unsafe temp cleanup");
  rmSync(resolved, { recursive: true });
});
const planned = (plan: Parameters<typeof makeFixtures>[0]) =>
  (rows = makeFixtures(plan));
type Context = { fixtures: Fixtures; log: Journal };
const successWork = async ({ log }: Context) => {
  committed = true;
  log.save("d1-http-scenarios");
  evidence(log, "d1-http", { requests: 54 });
  evidence(log, "d1-read-only", {
    academicReads: 32,
    sameTransaction: true,
    isolation: "repeatable read",
  });
  evidence(log, "d1-academic-unchanged", { tables: 6, authRevocations: 3 });
};
const finish = async ({ log }: Context) => {
  log.state.credentialsDisabled = true;
  evidence(log, "d1-credentials-disabled", { users: 8, sessions: 10 });
};
const manifest = () =>
  JSON.parse(readFileSync(join(root, io.runId, "manifest.json"), "utf8"));
describe("D1 lifecycle in temporary directories, mocked database only", () => {
  it("closes only with complete evidence and exact retained counts, without fake races/rollback", async () => {
    await withStudentRun(planned, successWork, finish, root);
    const log = manifest();
    expect(log.phase).toBe("retained-and-verified");
    expect(log.persistence).toBe(true);
    expect(log.rollback).toBe(false);
    expect(log.raceVerified).not.toBe(true);
    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
    expect(existsSync(root + ".maintenance.lock")).toBe(false);
  });
  it.each(["preparation", "scenario"])(
    "retains original %s phase and finalizes after failure",
    async (stage) => {
      const finalize = vi.fn(finish);
      await expect(
        withStudentRun(
          planned,
          async (ctx) => {
            ctx.log.save("d1-" + stage);
            throw new Error("DO_NOT_LOG_SECRET");
          },
          finalize,
          root,
        ),
      ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");
      expect(finalize).toHaveBeenCalledOnce();
      const log = manifest();
      expect(log.failure).toBe("D1_FAILED_WORK");
      expect(log.diagnostics).toContainEqual({
        kind: "d1-failure",
        stage: "work",
        phase: "d1-" + stage,
      });
      expect(JSON.stringify(log)).not.toContain("DO_NOT_LOG_SECRET");
      expect(log.final).toBeDefined();
      expect(log.historyAfter).toEqual(log.baseline);
      expect(log.persistence).toBe(false);
      expect(existsSync(join(root, "active-run.lock"))).toBe(true);
    },
  );

  it("F - completa la limpieza antes de persistir el cierre exitoso", async () => {
    const events: string[] = [];

    let manifestFile = "";

    const disconnect = vi.fn(async () => {
      events.push("disconnect");

      const runId = readFileSync(join(root, "active-run.lock"), "utf8");

      manifestFile = join(root, runId, "manifest.json");

      const persisted = JSON.parse(
        readFileSync(manifestFile, "utf8"),
      ) as Journal["state"];

      expect(persisted.phase).toBe("d1-integrity-verified");

      expect(persisted.phases).not.toContain("retained-and-verified");

      expect(existsSync(root + ".maintenance.lock")).toBe(true);
    });

    await withStudentHttpLifecycle(
      (beforeClosure) =>
        withStudentRun(planned, successWork, finish, root, beforeClosure),

      {
        resetReadProof: () => {
          events.push("reset-proof");
        },

        restoreConsole: () => {
          events.push("restore-console");
        },

        disconnect,
      },
    );

    expect(disconnect).toHaveBeenCalledTimes(1);

    expect(events).toEqual(["reset-proof", "restore-console", "disconnect"]);

    const persisted = JSON.parse(
      readFileSync(manifestFile, "utf8"),
    ) as Journal["state"];

    expect(persisted.phase).toBe("retained-and-verified");

    expect(persisted.phases.slice(-3)).toEqual([
      "d1-integrity-verified",
      "d1-http-cleanup-verified",
      "retained-and-verified",
    ]);

    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
  });

  it("F - rechaza el cierre cuando falla la desconexión", async () => {
    const privateMarker = "SYNTHETIC_PRIVATE_D1_DISCONNECT";

    const disconnect = vi.fn(async () => {
      throw new Error(privateMarker);
    });

    const restoreConsole = vi.fn();

    const resetReadProof = vi.fn();

    await expect(
      withStudentHttpLifecycle(
        (beforeClosure) =>
          withStudentRun(planned, successWork, finish, root, beforeClosure),

        {
          resetReadProof,
          restoreConsole,
          disconnect,
        },
      ),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(disconnect).toHaveBeenCalledTimes(1);

    expect(resetReadProof).toHaveBeenCalledTimes(1);

    expect(restoreConsole).toHaveBeenCalledTimes(1);

    const runId = readFileSync(join(root, "active-run.lock"), "utf8");

    const content = readFileSync(join(root, runId, "manifest.json"), "utf8");

    const persisted = JSON.parse(content) as Journal["state"];

    expect(persisted.failure).toBe("D1_FAILED_CLEANUP");

    expect(persisted.phase).toBe("d1-manual-reconciliation-required");

    expect(persisted.phases).not.toContain("retained-and-verified");

    expect(persisted.phases).not.toContain("d1-http-cleanup-verified");

    expect(persisted.credentialsDisabled).toBe(true);

    expect(content).not.toContain(privateMarker);
  });

  it("F - ejecuta la limpieza de respaldo después de un fallo de escenarios", async () => {
    const disconnect = vi.fn(async () => undefined);

    const restoreConsole = vi.fn();

    const resetReadProof = vi.fn();

    const finalize = vi.fn(finish);

    await expect(
      withStudentHttpLifecycle(
        (beforeClosure) =>
          withStudentRun(
            planned,

            async (context) => {
              await successWork(context);

              throw new Error("SYNTHETIC_WORK_FAILURE");
            },

            finalize,

            root,

            beforeClosure,
          ),

        {
          resetReadProof,
          restoreConsole,
          disconnect,
        },
      ),
    ).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");

    expect(finalize).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(restoreConsole).toHaveBeenCalledTimes(1);
    expect(resetReadProof).toHaveBeenCalledTimes(1);

    const runId = readFileSync(join(root, "active-run.lock"), "utf8");
    const persisted = JSON.parse(
      readFileSync(join(root, runId, "manifest.json"), "utf8"),
    ) as Journal["state"];

    expect(persisted.failure).toBe("D1_FAILED_WORK");
    expect(persisted.phases).not.toContain("retained-and-verified");
  });

  it("F - conserva el fallo principal y el fallo de limpieza de respaldo", async () => {
    const primary = new Error("SYNTHETIC_PRIMARY_FAILURE");
    const disconnect = vi.fn(async () => {
      throw new Error("SYNTHETIC_PRIVATE_DRIVER_FAILURE");
    });
    const resetReadProof = vi.fn();
    const restoreConsole = vi.fn();
    const error: unknown = await withStudentHttpLifecycle(
      async () => {
        throw primary;
      },

      {
        resetReadProof,
        restoreConsole,
        disconnect,
      },
    ).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(AggregateError);

    if (!(error instanceof AggregateError)) {
      throw new Error("EXPECTED_STUDENT_CLEANUP_AGGREGATE");
    }

    expect(error.cause).toBe(primary);
    expect(error.errors).toEqual([
      primary,

      expect.objectContaining({
        message: "D1_CLIENT_CLOSE_FAILED",
      }),
    ]);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(resetReadProof).toHaveBeenCalledTimes(1);
    expect(restoreConsole).toHaveBeenCalledTimes(1);
  });

  it("retains both primary and secondary failures", async () => {
    await expect(
      withStudentRun(
        planned,
        async (ctx) => {
          ctx.log.save("d1-http-scenarios");
          throw new Error("first");
        },
        async () => {
          throw new Error("second");
        },
        root,
      ),
    ).rejects.toThrow();
    const log = manifest();
    expect(log.failure).toBe("D1_FAILED_WORK");
    expect(
      log.diagnostics
        .filter((d: { kind: string }) => d.kind === "d1-failure")
        .map((d: { stage: string }) => d.stage),
    ).toEqual(["work", "finalization"]);
  });
  it("records finalization-only failure", async () => {
    await expect(
      withStudentRun(
        planned,
        successWork,
        async () => {
          throw new Error("secret");
        },
        root,
      ),
    ).rejects.toThrow();
    expect(manifest().failure).toBe("D1_FAILED_FINALIZATION");
  });
  it("records an additional inventory failure without overwriting the original error", async () => {
    await expect(
      withStudentRun(
        planned,
        async (ctx) => {
          ctx.log.save("d1-preparing-fixtures");
          io.observe.mockRejectedValue(new Error("private driver diagnostic"));
          throw new Error("private work error");
        },
        finish,
        root,
      ),
    ).rejects.toThrow();
    const log = manifest();
    expect(log.failure).toBe("D1_FAILED_WORK");
    expect(log.diagnostics).toContainEqual({
      kind: "d1-failure",
      stage: "failure-inventory",
    });
    expect(JSON.stringify(log)).not.toContain("private");
  });
  it.each([
    "d1-http",
    "d1-read-only",
    "d1-academic-unchanged",
    "d1-credentials-disabled",
  ])("refuses missing %s", async (kind) => {
    await expect(
      withStudentRun(
        planned,
        successWork,
        async (ctx) => {
          await finish(ctx);
          ctx.log.state.diagnostics = ctx.log.state.diagnostics!.filter(
            (d) => Reflect.get(d, "kind") !== kind,
          );
        },
        root,
      ),
    ).rejects.toThrow();
    expect(existsSync(join(root, "active-run.lock"))).toBe(true);
  });
  it.each([
    "detail",
    "credentials",
    "ownership",
    "fixtures",
    "history",
    "delta",
    "race",
  ])("refuses invalid %s", async (fault) => {
    await expect(
      withStudentRun(
        planned,
        async (ctx) => {
          await successWork(ctx);
          if (fault === "ownership")
            ctx.log.state.owned.users!.push(randomUUID());
          if (fault === "fixtures")
            ctx.fixtures.owned.users!.push(randomUUID());
          if (fault === "history") changedHistory = true;
          if (fault === "delta") committed = false;
          if (fault === "race") ctx.log.state.raceVerified = true;
          if (fault === "detail")
            Reflect.set(
              ctx.log.state.diagnostics!.find(
                (d) => Reflect.get(d, "kind") === "d1-read-only",
              )!,
              "sameTransaction",
              false,
            );
        },
        async (ctx) => {
          await finish(ctx);
          if (fault === "credentials")
            ctx.log.state.credentialsDisabled = false;
        },
        root,
      ),
    ).rejects.toThrow();
    expect(manifest().phase).toBe("d1-manual-reconciliation-required");
  });
  it("finalizes with reserved identities even when work mutates its fixture plan", async () => {
    let original: string | undefined;
    await expect(
      withStudentRun(
        planned,
        async (ctx) => {
          original = ctx.fixtures.users[0]!.id;
          ctx.fixtures.users[0]!.id = randomUUID();
          throw new Error("work failed");
        },
        async (ctx) => {
          expect(ctx.fixtures.users[0]!.id).toBe(original);
        },
        root,
      ),
    ).rejects.toThrow();
  });
  it.each(["active-run.lock", "closure-in-progress"])(
    "refuses pending %s before inventory",
    async (lock) => {
      mkdirSync(root);
      writeFileSync(join(root, lock), "synthetic lock");
      await expect(
        withStudentRun(planned, successWork, finish, root),
      ).rejects.toThrow("D1_PENDING_EXECUTION");
      expect(io.observe).not.toHaveBeenCalled();
    },
  );
  it("refuses a maintenance lock without deleting it", async () => {
    writeFileSync(root + ".maintenance.lock", "synthetic owner");
    await expect(
      withStudentRun(planned, successWork, finish, root),
    ).rejects.toThrow();
    expect(readFileSync(root + ".maintenance.lock", "utf8")).toBe(
      "synthetic owner",
    );
  });
  it("refuses a reused run UUID after successful closure", async () => {
    await withStudentRun(planned, successWork, finish, root);
    await expect(
      withStudentRun(planned, successWork, finish, root),
    ).rejects.toThrow("D1_RUN_ID_ALREADY_USED");
  });
  it("refuses an unreconciled prior manifest without touching it", async () => {
    const prior = join(root, randomUUID());
    mkdirSync(prior, { recursive: true });
    const file = join(prior, "manifest.json");
    const text = JSON.stringify({ phase: "failed" });
    writeFileSync(file, text);
    await expect(
      withStudentRun(planned, successWork, finish, root),
    ).rejects.toThrow();
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(io.observe).not.toHaveBeenCalled();
  });
});

describe("D2.6 - D1 HTTP cleanup", () => {
  function makeCleanup() {
    const order: string[] = [];

    const cleanup = {
      resetReadProof: vi.fn(() => {
        order.push("reset");
      }),

      restoreConsole: vi.fn(() => {
        order.push("restore");
      }),

      disconnect: vi.fn(async () => {
        order.push("disconnect");
      }),
    };

    return { cleanup, order };
  }

  it("returns the result and executes cleanup in order", async () => {
    const { cleanup, order } = makeCleanup();

    const result = { completed: true };

    const received = await withStudentHttpCleanup(async () => {
      order.push("work");
      return result;
    }, cleanup);

    expect(received).toBe(result);

    expect(order).toEqual(["work", "reset", "restore", "disconnect"]);

    expect(cleanup.resetReadProof).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);
    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
  });

  it("preserves the original execution error", async () => {
    const { cleanup, order } = makeCleanup();

    const original = new Error("SYNTHETIC_D1_FAILURE");

    await expect(
      withStudentHttpCleanup(async () => {
        order.push("work");

        throw original;
      }, cleanup),
    ).rejects.toBe(original);

    expect(order).toEqual(["work", "reset", "restore", "disconnect"]);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
  });

  it("sanitizes a disconnect failure after successful work", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error("SYNTHETIC_PRIVATE_DRIVER_DETAILS"),
    );

    await expect(
      withStudentHttpCleanup(async () => "completed", cleanup),
    ).rejects.toMatchObject({
      message: "D1_CLIENT_CLOSE_FAILED",
    });

    expect(cleanup.resetReadProof).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);
    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
  });

  it("preserves execution and sanitized disconnect failures", async () => {
    const { cleanup } = makeCleanup();

    const original = new Error("SYNTHETIC_D1_FAILURE");

    cleanup.disconnect.mockRejectedValueOnce(
      new Error("SYNTHETIC_PRIVATE_DRIVER_DETAILS"),
    );

    const failure: unknown = await withStudentHttpCleanup(async () => {
      throw original;
    }, cleanup).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);

    if (!(failure instanceof AggregateError)) {
      throw new Error("Expected AggregateError");
    }

    expect(failure.message).toBe("OFFICIAL_WORK_AND_CLEANUP_FAILED");

    expect(failure.errors).toHaveLength(2);

    expect(failure.errors[0]).toBe(original);

    expect(failure.errors[1]).toMatchObject({
      message: "D1_CLIENT_CLOSE_FAILED",
    });

    expect(failure.cause).toBe(original);

    expect(String(failure.errors[1])).not.toContain(
      "SYNTHETIC_PRIVATE_DRIVER_DETAILS",
    );

    expect(failure.errors[1]).not.toHaveProperty("cause");

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
  });

  it("preserves an undefined rejection as an execution failure", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error("SYNTHETIC_DISCONNECT_FAILURE"),
    );

    const failure: unknown = await withStudentHttpCleanup(
      () => Promise.reject(undefined),
      cleanup,
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);

    if (!(failure instanceof AggregateError)) {
      throw new Error("Expected AggregateError");
    }

    expect(failure.errors).toHaveLength(2);
    expect(failure.errors[0]).toBeUndefined();

    expect(failure.errors[1]).toMatchObject({
      message: "D1_CLIENT_CLOSE_FAILED",
    });

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
  });
});
