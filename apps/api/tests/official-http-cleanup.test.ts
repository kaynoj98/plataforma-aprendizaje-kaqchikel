import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";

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

import {
  withOfficialHttpCleanup,
} from "./official-support/http-cleanup.js";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_CLEANUP_DETAILS";

const B3_DISCONNECT_CODE =
  "OFFICIAL_B3_CLIENT_CLOSE_FAILED";

const B3_RESTORE_CODE =
  "OFFICIAL_B3_CONSOLE_RESTORE_FAILED";

const PUBLICATION_DISCONNECT_CODE =
  "OFFICIAL_PUBLICATION_CLIENT_CLOSE_FAILED";

function makeCleanup() {
  const order: string[] = [];

  const cleanup = {
    disconnect: vi.fn(async () => {
      order.push("disconnect");
    }),

    restoreConsole: vi.fn(() => {
      order.push("restore");
    }),
  };

  return {
    cleanup,
    order,
  };
}

function expectSanitized(
  error: unknown,
  expectedCode: string,
): void {
  expect(error).toBeInstanceOf(Error);

  if (!(error instanceof Error)) {
    throw new Error("EXPECTED_ERROR_INSTANCE");
  }

  expect(error.message).toBe(expectedCode);

  expect(Object.hasOwn(error, "cause")).toBe(false);
  expect(Object.hasOwn(error, "errors")).toBe(false);

  expect(
    inspect(error, {
      showHidden: true,
      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

function expectAggregate(
  error: unknown,
): AggregateError {
  expect(error).toBeInstanceOf(AggregateError);

  if (!(error instanceof AggregateError)) {
    throw new Error("EXPECTED_AGGREGATE_ERROR");
  }

  expect(error.message).toBe(
    "OFFICIAL_WORK_AND_CLEANUP_FAILED",
  );

  expect(error.errors).toHaveLength(2);

  return error;
}

describe("Limpieza segura de integraciones oficiales", () => {
  it("preserva el resultado y el orden de limpieza de B3", async () => {
    const { cleanup, order } = makeCleanup();

    const original = {
      completed: true,
    };

    const work = vi.fn(async () => {
      order.push("work");

      return original;
    });

    const result = await withOfficialHttpCleanup(
      "B3",
      work,
      cleanup,
    );

    expect(result).toBe(original);

    expect(order).toEqual([
      "work",
      "disconnect",
      "restore",
    ]);

    expect(work).toHaveBeenCalledTimes(1);
    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);
  });

  it("permite la desconexión de publicación sin restaurador adicional", async () => {
    const { cleanup, order } = makeCleanup();

    const result = await withOfficialHttpCleanup(
      "PUBLICATION",
      async () => {
        order.push("work");

        return "completed";
      },
      {
        disconnect: cleanup.disconnect,
      },
    );

    expect(result).toBe("completed");

    expect(order).toEqual([
      "work",
      "disconnect",
    ]);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).not.toHaveBeenCalled();
  });

  it("preserva el error principal cuando la limpieza tiene éxito", async () => {
    const { cleanup } = makeCleanup();

    const original = new Error(
      "SYNTHETIC_WORK_FAILURE",
    );

    await expect(
      withOfficialHttpCleanup(
        "B3",
        async () => {
          throw original;
        },
        cleanup,
      ),
    ).rejects.toBe(original);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);
  });

  it("sanitiza la desconexión de B3 e intenta restaurar la consola", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error(PRIVATE_MARKER),
    );

    const failure: unknown = await withOfficialHttpCleanup(
      "B3",
      async () => "completed",
      cleanup,
    ).catch((error: unknown) => error);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);

    expectSanitized(
      failure,
      B3_DISCONNECT_CODE,
    );
  });

  it("sanitiza la desconexión de publicación", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error(PRIVATE_MARKER),
    );

    const failure: unknown = await withOfficialHttpCleanup(
      "PUBLICATION",
      async () => "completed",
      {
        disconnect: cleanup.disconnect,
      },
    ).catch((error: unknown) => error);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);

    expectSanitized(
      failure,
      PUBLICATION_DISCONNECT_CODE,
    );
  });

  it("sanitiza un fallo de restauración de consola", async () => {
    const { cleanup } = makeCleanup();

    cleanup.restoreConsole.mockImplementationOnce(() => {
      throw new Error(PRIVATE_MARKER);
    });

    const failure: unknown = await withOfficialHttpCleanup(
      "B3",
      async () => "completed",
      cleanup,
    ).catch((error: unknown) => error);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);

    expectSanitized(
      failure,
      B3_RESTORE_CODE,
    );
  });

  it("conserva ambos fallos sanitizados de limpieza", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error(PRIVATE_MARKER + "_DISCONNECT"),
    );

    cleanup.restoreConsole.mockImplementationOnce(() => {
      throw new Error(PRIVATE_MARKER + "_RESTORE");
    });

    const failure: unknown = await withOfficialHttpCleanup(
      "B3",
      async () => "completed",
      cleanup,
    ).catch((error: unknown) => error);

    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);

    const aggregate = expectAggregate(failure);

    expectSanitized(
      aggregate.errors[0],
      B3_DISCONNECT_CODE,
    );

    expectSanitized(
      aggregate.errors[1],
      B3_RESTORE_CODE,
    );

    expect(aggregate.cause).toBe(
      aggregate.errors[0],
    );
  });

  it("preserva el fallo principal y el fallo sanitizado de desconexión", async () => {
    const { cleanup } = makeCleanup();

    const original = new Error(
      "SYNTHETIC_WORK_FAILURE",
    );

    cleanup.disconnect.mockRejectedValueOnce(
      new Error(PRIVATE_MARKER),
    );

    const work = vi.fn(async () => {
      throw original;
    });

    const failure: unknown = await withOfficialHttpCleanup(
      "B3",
      work,
      cleanup,
    ).catch((error: unknown) => error);

    expect(work).toHaveBeenCalledTimes(1);
    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);

    const aggregate = expectAggregate(failure);

    expect(aggregate.errors[0]).toBe(original);
    expect(aggregate.cause).toBe(original);

    expectSanitized(
      aggregate.errors[1],
      B3_DISCONNECT_CODE,
    );
  });

  it("preserva un rechazo undefined junto con ambos fallos de limpieza", async () => {
    const { cleanup } = makeCleanup();

    cleanup.disconnect.mockRejectedValueOnce(
      new Error(PRIVATE_MARKER + "_DISCONNECT"),
    );

    cleanup.restoreConsole.mockImplementationOnce(() => {
      throw new Error(PRIVATE_MARKER + "_RESTORE");
    });

    const work = vi.fn(
      () => Promise.reject(undefined),
    );

    const failure: unknown = await withOfficialHttpCleanup(
      "B3",
      work,
      cleanup,
    ).catch((error: unknown) => error);

    expect(work).toHaveBeenCalledTimes(1);
    expect(cleanup.disconnect).toHaveBeenCalledTimes(1);
    expect(cleanup.restoreConsole).toHaveBeenCalledTimes(1);

    const outer = expectAggregate(failure);

    expect(outer.errors[0]).toBeUndefined();

    expect(Object.hasOwn(outer, "cause")).toBe(true);
    expect(outer.cause).toBeUndefined();

    const inner = expectAggregate(
      outer.errors[1],
    );

    expectSanitized(
      inner.errors[0],
      B3_DISCONNECT_CODE,
    );

    expectSanitized(
      inner.errors[1],
      B3_RESTORE_CODE,
    );

    expect(
      inspect(outer, {
        showHidden: true,
        depth: 10,
      }),
    ).not.toContain(PRIVATE_MARKER);
  });
});