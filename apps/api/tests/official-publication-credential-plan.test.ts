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

import { reservePublicationCredentials } from "./official-publish/credential-plan.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

const STUDENT_1 = "22222222-2222-4222-8222-222222222222";

const STUDENT_2 = "33333333-3333-4333-8333-333333333333";

const FOREIGN_ID = "99999999-9999-4999-8999-999999999999";

function makePlan() {
  return {
    runId: RUN_ID,
    userId: ADMIN_ID,
  };
}

function generator(first = STUDENT_1, second = STUDENT_2) {
  return vi
    .fn<() => string>()
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(second);
}

describe("C3-C5 - Reserva de identidades de credenciales", () => {
  it.each(["C3", "C4"] as const)(
    "reserva únicamente al administrador en %s",
    (mode) => {
      const generateId = generator();

      const reserved = reservePublicationCredentials(
        mode,
        makePlan(),
        generateId,
      );

      expect(reserved).toEqual({
        administrator: {
          mode,
          runId: RUN_ID,
          userId: ADMIN_ID,
        },
        academic: null,
      });

      expect(generateId).not.toHaveBeenCalled();
    },
  );

  it("reserva al administrador y dos estudiantes independientes en C5", () => {
    const generateId = generator();

    const reserved = reservePublicationCredentials(
      "C5",
      makePlan(),
      generateId,
    );

    expect(reserved).toEqual({
      administrator: {
        mode: "C5",
        runId: RUN_ID,
        userId: ADMIN_ID,
      },

      academic: {
        runId: RUN_ID,
        administratorId: ADMIN_ID,
        studentIds: [STUDENT_1, STUDENT_2],
      },
    });

    expect(generateId).toHaveBeenCalledTimes(2);
  });

  it("protege las identidades contra modificaciones del plan original", () => {
    const plan = makePlan();

    const reserved = reservePublicationCredentials("C5", plan, generator());

    plan.runId = FOREIGN_ID;
    plan.userId = FOREIGN_ID;

    expect(reserved.administrator.runId).toBe(RUN_ID);

    expect(reserved.administrator.userId).toBe(ADMIN_ID);

    expect(reserved.academic?.runId).toBe(RUN_ID);

    expect(reserved.academic?.administratorId).toBe(ADMIN_ID);

    expect(Object.isFrozen(reserved)).toBe(true);

    expect(Object.isFrozen(reserved.administrator)).toBe(true);

    expect(Object.isFrozen(reserved.academic)).toBe(true);

    expect(Object.isFrozen(reserved.academic!.studentIds)).toBe(true);

    expect(Reflect.set(reserved.academic!.studentIds, "0", FOREIGN_ID)).toBe(
      false,
    );

    expect(Reflect.set(reserved.administrator, "userId", FOREIGN_ID)).toBe(
      false,
    );

    expect(reserved.academic?.studentIds).toEqual([STUDENT_1, STUDENT_2]);
  });

  it.each([
    {
      name: "estudiantes duplicados",
      ids: [STUDENT_1, STUDENT_1],
    },
    {
      name: "identificador del administrador",
      ids: [STUDENT_1, ADMIN_ID],
    },
    {
      name: "identificador inválido",
      ids: [STUDENT_1, "invalid-id"],
    },
  ])("rechaza una reserva con $name", ({ ids }) => {
    expect(() =>
      reservePublicationCredentials(
        "C5",
        makePlan(),
        generator(ids[0]!, ids[1]!),
      ),
    ).toThrow("OFFICIAL_C5_ACADEMIC_PLAN_INVALID");
  });

  it.each([
    {
      runId: "invalid-run",
      userId: ADMIN_ID,
    },
    {
      runId: RUN_ID,
      userId: "invalid-admin",
    },
  ])(
    "rechaza identidades administrativas inválidas antes de generar estudiantes",
    (plan) => {
      const generateId = generator();

      expect(() =>
        reservePublicationCredentials("C5", plan, generateId),
      ).toThrow("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");

      expect(generateId).not.toHaveBeenCalled();
    },
  );

  it("genera dos UUID independientes mediante el generador predeterminado", () => {
    const reserved = reservePublicationCredentials("C5", makePlan());

    const ids = reserved.academic!.studentIds;

    expect(ids).toHaveLength(2);

    expect(new Set(ids).size).toBe(2);

    expect(ids).not.toContain(ADMIN_ID);

    for (const id of ids) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });
});
