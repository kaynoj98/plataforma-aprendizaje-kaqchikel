import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { withPreservedCleanup } from "./official-support/cleanup.js";
import { withOfficialHttpCleanup } from "./official-support/http-cleanup.js";
import { withStudentHttpCleanup } from "./official-student/http-cleanup.js";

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

import {
  withOfficialExecutionBoundary,
  type OfficialExecutionScope,
} from "./official-support/execution-boundary.js";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_DRIVER_DETAILS";

async function expectSafeFailure(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  await expect(promise).rejects.toThrow(expectedCode);

  const error: unknown = await promise.catch((failure: unknown) => failure);

  expect(error).toBeInstanceOf(Error);

  if (!(error instanceof Error)) {
    throw new Error("EXPECTED_ERROR_INSTANCE");
  }

  expect(error.message).toBe(expectedCode);

  expect(error).not.toBeInstanceOf(AggregateError);

  expect(Object.hasOwn(error, "cause")).toBe(false);
  expect(Object.hasOwn(error, "errors")).toBe(false);

  expect(
    inspect(error, {
      showHidden: true,
      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

describe("Límite seguro de ejecución oficial", () => {
  it("preserva el resultado original de una operación exitosa", async () => {
    const original = {
      completed: true,
      retainedRows: 10,
    };

    const work = vi.fn(async () => original);

    const result = await withOfficialExecutionBoundary("B3", work);

    expect(result).toBe(original);
    expect(work).toHaveBeenCalledTimes(1);
  });

  const scopes = [
    ["B3", "OFFICIAL_B3_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY"],
    [
      "PUBLICATION",
      "OFFICIAL_PUBLICATION_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
    ],
    ["D1", "OFFICIAL_D1_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY"],
  ] as const satisfies ReadonlyArray<readonly [OfficialExecutionScope, string]>;

  it.each(scopes)(
    "sanitiza excepciones internas de %s",
    async (scope, expectedCode) => {
      const original = new Error(PRIVATE_MARKER);

      const work = vi.fn(async () => {
        throw original;
      });

      await expectSafeFailure(
        withOfficialExecutionBoundary(scope, work),
        expectedCode,
      );

      expect(work).toHaveBeenCalledTimes(1);
    },
  );

  it("no expone excepciones anidadas de AggregateError", async () => {
    const primary = new Error(PRIVATE_MARKER + "_PRIMARY");

    const secondary = new Error(PRIVATE_MARKER + "_CLEANUP");

    const aggregate = new AggregateError(
      [primary, secondary],
      "OFFICIAL_WORK_AND_CLEANUP_FAILED",
      {
        cause: primary,
      },
    );

    await expectSafeFailure(
      withOfficialExecutionBoundary("D1", async () => {
        throw aggregate;
      }),
      "OFFICIAL_D1_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
    );
  });

  it.each([undefined, PRIVATE_MARKER])(
    "sanitiza rechazos que no son instancias de Error: %s",
    async (failure) => {
      await expectSafeFailure(
        withOfficialExecutionBoundary("B3", () => Promise.reject(failure)),
        "OFFICIAL_B3_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
      );
    },
  );

  it("sanitiza excepciones síncronas de la operación", async () => {
    const work = vi.fn(() => {
      throw new Error(PRIVATE_MARKER);
    });

    await expectSafeFailure(
      withOfficialExecutionBoundary("PUBLICATION", work),
      "OFFICIAL_PUBLICATION_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
    );

    expect(work).toHaveBeenCalledTimes(1);
  });
});

describe("F - Composición del límite seguro y limpieza", () => {
  const modes = ["B3", "PUBLICATION", "D1"] as const;

  it.each(modes)(
    "conserva el resultado y completa la limpieza en %s",

    async (mode) => {
      const events: string[] = [];

      const work = vi.fn(async () => {
        events.push("work");

        return "verified";
      });

      const disconnect = vi.fn(async () => {
        events.push("disconnect");
      });

      const restoreConsole = vi.fn(() => {
        events.push("restore-console");
      });

      const resetReadProof = vi.fn(() => {
        events.push("reset-proof");
      });

      const result = await withOfficialExecutionBoundary(
        mode,

        () =>
          mode === "D1"
            ? withStudentHttpCleanup(work, {
                disconnect,
                restoreConsole,
                resetReadProof,
              })
            : withOfficialHttpCleanup(mode, work, {
                disconnect,
                restoreConsole,
              }),
      );

      expect(result).toBe("verified");

      expect(work).toHaveBeenCalledTimes(1);

      expect(disconnect).toHaveBeenCalledTimes(1);

      expect(restoreConsole).toHaveBeenCalledTimes(1);

      expect(events).toEqual(
        mode === "D1"
          ? ["work", "reset-proof", "restore-console", "disconnect"]
          : ["work", "disconnect", "restore-console"],
      );
    },
  );

  it.each(modes)(
    "oculta errores agregados únicamente después de intentar la limpieza en %s",

    async (mode) => {
      const privateWork = "SYNTHETIC_PRIVATE_EXECUTION_FAILURE";

      const privateCleanup = "SYNTHETIC_PRIVATE_CLEANUP_FAILURE";

      const work = vi.fn(async () => {
        throw new Error(privateWork);
      });

      const cleanup = vi.fn(async () => {
        throw new Error(privateCleanup);
      });

      const error: unknown = await withOfficialExecutionBoundary(
        mode,

        () => withPreservedCleanup(work, cleanup),
      ).catch((failure: unknown) => failure);

      expect(work).toHaveBeenCalledTimes(1);

      expect(cleanup).toHaveBeenCalledTimes(1);

      expect(error).toBeInstanceOf(Error);

      if (!(error instanceof Error)) {
        throw new Error("EXPECTED_SAFE_EXECUTION_ERROR");
      }

      expect(error.message).toBe(
        `OFFICIAL_${mode}_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY`,
      );

      expect(error).not.toBeInstanceOf(AggregateError);

      expect(Object.hasOwn(error, "cause")).toBe(false);

      expect(Object.hasOwn(error, "errors")).toBe(false);

      expect(String(error.stack)).not.toContain(privateWork);

      expect(String(error.stack)).not.toContain(privateCleanup);
    },
  );
});

it("sanitiza excepciones internas de D2", async () => {
  const error = await withOfficialExecutionBoundary(
    "D2",

    async () => {
      throw new Error("SYNTHETIC_PRIVATE_D2_DATABASE_FAILURE");
    },
  ).catch((error: unknown) => error);

  expect(error).toBeInstanceOf(Error);

  expect(error).toHaveProperty(
    "message",
    "OFFICIAL_D2_EXECUTION_FAILED_REVIEW_STATE_NO_RETRY",
  );

  expect(error).not.toHaveProperty("cause");

  expect(error).not.toHaveProperty("errors");

  expect(String(error)).not.toContain("SYNTHETIC_PRIVATE_D2_DATABASE_FAILURE");
});
