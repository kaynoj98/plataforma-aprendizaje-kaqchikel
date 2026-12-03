import { inspect } from "node:util";

import { describe, expect, it, vi } from "vitest";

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

import type { PublicationRunMode } from "./official-publish/authorization.js";

import { runPublicationFinalization } from "./official-publish/finalization.js";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_PUBLICATION_FINALIZATION";

type Stage = "server" | "administrator" | "academic";

const modes: PublicationRunMode[] = ["C3", "C4", "C5"];

const codes = {
  server: "OFFICIAL_PUBLICATION_SERVER_CLOSE_FAILED",

  administrator: "OFFICIAL_PUBLICATION_ADMIN_FINALIZATION_FAILED",

  academic: "OFFICIAL_PUBLICATION_ACADEMIC_FINALIZATION_FAILED",
} as const;

function makeSteps(
  mode: PublicationRunMode,
  fixtureAttempted = true,
  failures: readonly Stage[] = [],
) {
  const order: Stage[] = [];

  const operation = (stage: Stage) =>
    vi.fn(async () => {
      order.push(stage);

      if (failures.includes(stage)) {
        throw new Error(PRIVATE_MARKER + "_" + stage);
      }
    });

  const steps = {
    mode,

    fixtureAttempted,

    closeServer: operation("server"),

    finalizeAdministrator: operation("administrator"),

    finalizeAcademicUsers: operation("academic"),
  };

  return {
    steps,
    order,
  };
}

function expectedOrder(
  mode: PublicationRunMode,
  fixtureAttempted: boolean,
): Stage[] {
  if (!fixtureAttempted) {
    return ["server"];
  }

  return mode === "C5"
    ? ["server", "administrator", "academic"]
    : ["server", "administrator"];
}

function expectSafeFailure(error: unknown, failures: readonly Stage[]): void {
  expect(error).toBeInstanceOf(AggregateError);

  if (!(error instanceof AggregateError)) {
    throw new Error("EXPECTED_PUBLICATION_AGGREGATE");
  }

  expect(error.message).toBe("OFFICIAL_PUBLICATION_FINALIZATION_FAILED");

  expect(
    error.errors.map((entry: unknown) =>
      entry instanceof Error ? entry.message : undefined,
    ),
  ).toEqual(failures.map((stage) => codes[stage]));

  expect(Object.hasOwn(error, "cause")).toBe(false);

  for (const entry of error.errors as unknown[]) {
    expect(entry).toBeInstanceOf(Error);

    if (!(entry instanceof Error)) {
      throw new Error("EXPECTED_SAFE_PUBLICATION_ERROR");
    }

    expect(Object.hasOwn(entry, "cause")).toBe(false);

    expect(Object.hasOwn(entry, "errors")).toBe(false);
  }

  expect(
    inspect(error, {
      showHidden: true,
      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

describe("C3-C5 - Coordinación segura de finalización", () => {
  it.each(modes)(
    "ejecuta las operaciones correspondientes a %s",
    async (mode) => {
      const { steps, order } = makeSteps(mode);

      await expect(runPublicationFinalization(steps)).resolves.toBeUndefined();

      expect(order).toEqual(expectedOrder(mode, true));

      expect(steps.closeServer).toHaveBeenCalledTimes(1);

      expect(steps.finalizeAdministrator).toHaveBeenCalledTimes(1);

      expect(steps.finalizeAcademicUsers).toHaveBeenCalledTimes(
        mode === "C5" ? 1 : 0,
      );
    },
  );

  it.each(modes)(
    "no finaliza credenciales de %s si no se intentaron crear fixtures",
    async (mode) => {
      const { steps, order } = makeSteps(mode, false);

      await expect(runPublicationFinalization(steps)).resolves.toBeUndefined();

      expect(order).toEqual(["server"]);

      expect(steps.closeServer).toHaveBeenCalledTimes(1);

      expect(steps.finalizeAdministrator).not.toHaveBeenCalled();

      expect(steps.finalizeAcademicUsers).not.toHaveBeenCalled();
    },
  );

  const failureCases: {
    mode: PublicationRunMode;
    failures: Stage[];
  }[] = [
    {
      mode: "C5",
      failures: ["server"],
    },
    {
      mode: "C5",
      failures: ["administrator"],
    },
    {
      mode: "C5",
      failures: ["academic"],
    },
    {
      mode: "C5",
      failures: ["server", "administrator"],
    },
    {
      mode: "C5",
      failures: ["server", "academic"],
    },
    {
      mode: "C5",
      failures: ["administrator", "academic"],
    },
    {
      mode: "C5",
      failures: ["server", "administrator", "academic"],
    },
    {
      mode: "C3",
      failures: ["server"],
    },
    {
      mode: "C3",
      failures: ["administrator"],
    },
    {
      mode: "C4",
      failures: ["server", "administrator"],
    },
  ];

  it.each(failureCases)(
    "$mode conserva los fallos de $failures e intenta las demás operaciones",
    async ({ mode, failures }) => {
      const { steps, order } = makeSteps(mode, true, failures);

      const error: unknown = await runPublicationFinalization(steps).catch(
        (failure: unknown) => failure,
      );

      expect(order).toEqual(expectedOrder(mode, true));

      expect(steps.closeServer).toHaveBeenCalledTimes(1);

      expect(steps.finalizeAdministrator).toHaveBeenCalledTimes(1);

      expect(steps.finalizeAcademicUsers).toHaveBeenCalledTimes(
        mode === "C5" ? 1 : 0,
      );

      expectSafeFailure(error, failures);
    },
  );

  it("no intenta finalizar credenciales cuando falla el cierre sin fixtures", async () => {
    const { steps, order } = makeSteps("C5", false, ["server"]);

    const error: unknown = await runPublicationFinalization(steps).catch(
      (failure: unknown) => failure,
    );

    expect(order).toEqual(["server"]);

    expect(steps.closeServer).toHaveBeenCalledTimes(1);

    expect(steps.finalizeAdministrator).not.toHaveBeenCalled();

    expect(steps.finalizeAcademicUsers).not.toHaveBeenCalled();

    expectSafeFailure(error, ["server"]);
  });
});
