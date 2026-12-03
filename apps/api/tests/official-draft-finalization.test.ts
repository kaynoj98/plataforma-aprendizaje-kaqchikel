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
  runDraftFinalization,
} from "./official-draft/finalization.js";

const PRIVATE_MARKER =
  "SYNTHETIC_PRIVATE_B3_FINALIZATION";

type Stage =
  | "primary"
  | "secondary"
  | "credentials";

const codes = {
  primary:
    "OFFICIAL_B3_PRIMARY_SERVER_CLOSE_FAILED",

  secondary:
    "OFFICIAL_B3_SECONDARY_SERVER_CLOSE_FAILED",

  credentials:
    "OFFICIAL_B3_CREDENTIAL_FINALIZATION_FAILED",
} as const;

function makeSteps(
  failures: readonly Stage[] = [],
  fixtureAttempted = true,
) {
  const order: Stage[] = [];

  const operation = (stage: Stage) =>
    vi.fn(async () => {
      order.push(stage);

      if (failures.includes(stage)) {
        throw new Error(
          PRIVATE_MARKER + "_" + stage,
        );
      }
    });

  const steps = {
    fixtureAttempted,

    closePrimary: operation("primary"),

    closeSecondary: operation("secondary"),

    finalizeCredentials: operation("credentials"),
  };

  return { steps, order };
}

function expectSafeFailures(
  error: unknown,
  failedStages: readonly Stage[],
): void {
  expect(error).toBeInstanceOf(AggregateError);

  if (!(error instanceof AggregateError)) {
    throw new Error(
      "EXPECTED_FINALIZATION_AGGREGATE",
    );
  }

  expect(error.message).toBe(
    "OFFICIAL_B3_FINALIZATION_FAILED",
  );

  expect(error.errors).toHaveLength(
    failedStages.length,
  );

  expect(
    error.errors.map((entry: unknown) =>
      entry instanceof Error
        ? entry.message
        : undefined,
    ),
  ).toEqual(
    failedStages.map((stage) => codes[stage]),
  );

  for (const entry of error.errors as unknown[]) {
    expect(entry).toBeInstanceOf(Error);

    if (!(entry instanceof Error)) {
      throw new Error("EXPECTED_SAFE_ERROR");
    }

    expect(Object.hasOwn(entry, "cause")).toBe(false);

    expect(Object.hasOwn(entry, "errors")).toBe(false);
  }

  expect(Object.hasOwn(error, "cause")).toBe(false);

  expect(
    inspect(error, {
      showHidden: true,
      depth: 10,
    }),
  ).not.toContain(PRIVATE_MARKER);
}

describe("B3 - Coordinación segura de finalización", () => {
  it("ejecuta todas las operaciones en orden cuando no existen fallos", async () => {
    const { steps, order } = makeSteps();

    await expect(
      runDraftFinalization(steps),
    ).resolves.toBeUndefined();

    expect(order).toEqual([
      "primary",
      "secondary",
      "credentials",
    ]);

    expect(steps.closePrimary).toHaveBeenCalledTimes(1);

    expect(steps.closeSecondary).toHaveBeenCalledTimes(1);

    expect(
      steps.finalizeCredentials,
    ).toHaveBeenCalledTimes(1);
  });

  it("no finaliza credenciales si no se intentaron crear fixtures", async () => {
    const { steps, order } = makeSteps([], false);

    await expect(
      runDraftFinalization(steps),
    ).resolves.toBeUndefined();

    expect(order).toEqual([
      "primary",
      "secondary",
    ]);

    expect(
      steps.finalizeCredentials,
    ).not.toHaveBeenCalled();
  });

  const failureCases: {
    name: string;
    failures: Stage[];
  }[] = [
    {
      name: "servidor principal",
      failures: ["primary"],
    },
    {
      name: "servidor secundario",
      failures: ["secondary"],
    },
    {
      name: "credenciales",
      failures: ["credentials"],
    },
    {
      name: "ambos servidores",
      failures: ["primary", "secondary"],
    },
    {
      name: "servidor principal y credenciales",
      failures: ["primary", "credentials"],
    },
    {
      name: "servidor secundario y credenciales",
      failures: ["secondary", "credentials"],
    },
    {
      name: "las tres operaciones",
      failures: [
        "primary",
        "secondary",
        "credentials",
      ],
    },
  ];

  it.each(failureCases)(
    "preserva los fallos de $name sin interrumpir las demás operaciones",
    async ({ failures }) => {
      const { steps, order } = makeSteps(failures);

      const failure: unknown =
        await runDraftFinalization(steps).catch(
          (error: unknown) => error,
        );

      expect(order).toEqual([
        "primary",
        "secondary",
        "credentials",
      ]);

      expect(steps.closePrimary).toHaveBeenCalledTimes(1);

      expect(steps.closeSecondary).toHaveBeenCalledTimes(1);

      expect(
        steps.finalizeCredentials,
      ).toHaveBeenCalledTimes(1);

      expectSafeFailures(failure, failures);
    },
  );

  it("intenta cerrar ambos servidores sin iniciar finalización cuando no hay fixtures", async () => {
    const { steps, order } = makeSteps(
      ["primary"],
      false,
    );

    const failure: unknown =
      await runDraftFinalization(steps).catch(
        (error: unknown) => error,
      );

    expect(order).toEqual([
      "primary",
      "secondary",
    ]);

    expect(steps.closePrimary).toHaveBeenCalledTimes(1);

    expect(steps.closeSecondary).toHaveBeenCalledTimes(1);

    expect(
      steps.finalizeCredentials,
    ).not.toHaveBeenCalled();

    expectSafeFailures(failure, ["primary"]);
  });
});