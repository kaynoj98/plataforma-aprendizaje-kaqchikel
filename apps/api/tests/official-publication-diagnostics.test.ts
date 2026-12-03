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

import { safePublicationFailure } from "./official-publish/failure-diagnostic.js";

import type { PublicationRunMode } from "./official-publish/authorization.js";

const PRIVATE_MARKER = "SYNTHETIC_PRIVATE_DRIVER_DETAILS";

describe("Diagnósticos seguros de publicación oficial", () => {
  const recognizedCodes = [
    ["C3", "OFFICIAL_C3_HISTORY_CHANGED"],
    ["C3", "OFFICIAL_C3_INCOMPLETE_EVIDENCE"],
    ["C4", "OFFICIAL_C4_INCOMPLETE_EVIDENCE"],
    ["C5", "OFFICIAL_C5_INCOMPLETE_EVIDENCE"],
  ] as const satisfies ReadonlyArray<readonly [PublicationRunMode, string]>;

  it.each(recognizedCodes)(
    "conserva el código reconocido de %s: %s",
    (mode, code) => {
      const error = new Error(code);

      expect(safePublicationFailure(mode, error)).toBe(code);
    },
  );

  const modes = ["C3", "C4", "C5"] as const;

  it.each(modes)(
    "rechaza códigos desconocidos con formato válido en %s",
    (mode) => {
      const error = new Error(`OFFICIAL_${mode}_${PRIVATE_MARKER}`);

      const diagnostic = safePublicationFailure(mode, error);

      expect(diagnostic).toBe(`${mode}_UNCLASSIFIED_FAILURE`);

      expect(diagnostic).not.toContain(PRIVATE_MARKER);
    },
  );

  it("rechaza extensiones de códigos reconocidos", () => {
    const error = new Error("OFFICIAL_C3_HISTORY_CHANGED_EXTRA");

    expect(safePublicationFailure("C3", error)).toBe("C3_UNCLASSIFIED_FAILURE");
  });

  const invalidErrors: ReadonlyArray<readonly [string, unknown]> = [
    ["undefined", undefined],

    ["cadena con código reconocido", "OFFICIAL_C3_HISTORY_CHANGED"],

    [
      "objeto con mensaje reconocido",
      {
        message: "OFFICIAL_C3_HISTORY_CHANGED",
      },
    ],

    [
      "AggregateError con información privada",
      new AggregateError(
        [new Error(PRIVATE_MARKER), new Error("OFFICIAL_C3_HISTORY_CHANGED")],
        "OFFICIAL_WORK_AND_CLEANUP_FAILED",
      ),
    ],
  ];

  it.each(invalidErrors)("clasifica de forma segura: %s", (_label, error) => {
    const diagnostic = safePublicationFailure("C3", error);

    expect(diagnostic).toBe("C3_UNCLASSIFIED_FAILURE");

    expect(diagnostic).not.toContain(PRIVATE_MARKER);
  });

  it("no incorpora la causa privada de un error reconocido", () => {
    const error = new Error("OFFICIAL_C3_HISTORY_CHANGED", {
      cause: new Error(PRIVATE_MARKER),
    });

    const diagnostic = safePublicationFailure("C3", error);

    expect(diagnostic).toBe("OFFICIAL_C3_HISTORY_CHANGED");

    expect(diagnostic).not.toContain(PRIVATE_MARKER);
  });

  it("clasifica de forma segura un mensaje cuyo getter falla", () => {
    const error = new Error();

    Object.defineProperty(error, "message", {
      configurable: true,

      get() {
        throw new Error(PRIVATE_MARKER);
      },
    });

    expect(safePublicationFailure("C5", error)).toBe("C5_UNCLASSIFIED_FAILURE");
  });
});

describe("E3 - Diagnósticos específicos de publicación", () => {
  it.each([
    "C3_UUID_COLLISION",
    "C3_RUN_ALREADY_EXISTS",
    "C3_FIRST_LOGIN_FAILED",
    "C3_SECOND_LOGIN_FAILED",
    "C3_COOKIE_CONFIGURATION",
    "C3_SESSIONS_NOT_INDEPENDENT",
    "C3_SESSION_COUNT",
    "C3_SESSION_OWNERSHIP",
    "C3_INITIAL_OWNERSHIP_MISMATCH",
  ])("conserva el diagnóstico compartido %s", (code) => {
    expect(safePublicationFailure("C3", new Error(code))).toBe(code);

    expect(safePublicationFailure("C4", new Error(code))).toBe(code);

    expect(safePublicationFailure("C5", new Error(code))).toBe(code);
  });

  it.each([
    "C5_ACADEMIC_PLAN_INVALID",
    "C5_PROBE_CHANGED_DATABASE",
    "C5_ARCHIVED_START_WRONG_REJECTION",
  ])("conserva el diagnóstico académico %s", (code) => {
    expect(safePublicationFailure("C5", new Error(code))).toBe(code);
  });

  it("rechaza detalles privados agregados a un código válido", () => {
    expect(
      safePublicationFailure(
        "C5",
        new Error("C3_SESSION_OWNERSHIP: SYNTHETIC_PRIVATE_DETAILS"),
      ),
    ).toBe("C5_UNCLASSIFIED_FAILURE");
  });
});
