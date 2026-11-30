import { describe, expect, it } from "vitest";

import {
  evaluateAssessmentAvailability,
  type AvailabilityInput,
} from "../src/modules/assessments/assessment.student-availability.js";

import type { AssessmentAvailability } from "../src/modules/assessments/assessment.student-dto.js";

import {
  studentCourseParamsSchema,
  studentAssessmentParamsSchema,
  studentAssessmentListQuerySchema,
  studentAssessmentDetailQuerySchema,
} from "../src/modules/assessments/assessment.student-schema.js";

const now = new Date("2026-11-30T19:00:00.000Z");

const before = new Date("2026-11-30T18:59:59.999Z");

const after = new Date("2026-11-30T19:00:00.001Z");

const publishedVersion = {
  maxAttempts: 2,
  opensAt: null,
  closesAt: null,
};

function makeInput(
  changes: Partial<AvailabilityInput> = {},
): AvailabilityInput {
  return {
    status: "PUBLISHED",
    publishedVersion,
    attemptsConsumed: 0,
    openAttempt: null,
    serverNow: now,
    ...changes,
  };
}

describe("D1 - disponibilidad académica", () => {
  const cases: {
    name: string;
    changes: Partial<AvailabilityInput>;
    expected: AssessmentAvailability | null;
    remaining: number;
  }[] = [
    {
      name: "publicada sin intentos",
      changes: {},
      expected: "AVAILABLE",
      remaining: 2,
    },
    {
      name: "una oportunidad consumida",
      changes: { attemptsConsumed: 1 },
      expected: "AVAILABLE",
      remaining: 1,
    },
    {
      name: "cupo agotado",
      changes: { attemptsConsumed: 2 },
      expected: "ATTEMPTS_EXHAUSTED",
      remaining: 0,
    },
    {
      name: "consumo histórico superior al cupo",
      changes: { attemptsConsumed: 3 },
      expected: "ATTEMPTS_EXHAUSTED",
      remaining: 0,
    },
    {
      name: "borrador no visible",
      changes: { status: "DRAFT" },
      expected: null,
      remaining: 0,
    },
    {
      name: "sin versión publicada",
      changes: { publishedVersion: null },
      expected: null,
      remaining: 0,
    },
    {
      name: "archivada sin intento abierto",
      changes: { status: "ARCHIVED" },
      expected: null,
      remaining: 0,
    },
    {
      name: "archivada con intento vigente",
      changes: {
        status: "ARCHIVED",
        attemptsConsumed: 1,
        openAttempt: { expiresAt: after },
      },
      expected: "RESUMABLE",
      remaining: 1,
    },
    {
      name: "archivada con intento vencido",
      changes: {
        status: "ARCHIVED",
        attemptsConsumed: 1,
        openAttempt: { expiresAt: before },
      },
      expected: null,
      remaining: 0,
    },
    {
      name: "intento vigente con cupo agotado",
      changes: {
        attemptsConsumed: 2,
        openAttempt: { expiresAt: after },
      },
      expected: "RESUMABLE",
      remaining: 0,
    },
    {
      name: "intento sin fecha de vencimiento",
      changes: {
        attemptsConsumed: 1,
        openAttempt: { expiresAt: null },
      },
      expected: "RESUMABLE",
      remaining: 1,
    },
    {
      name: "intento vencido sigue consumiendo cupo",
      changes: {
        attemptsConsumed: 1,
        openAttempt: { expiresAt: before },
      },
      expected: "AVAILABLE",
      remaining: 1,
    },
    {
      name: "intento vence exactamente ahora",
      changes: {
        attemptsConsumed: 2,
        openAttempt: { expiresAt: now },
      },
      expected: "ATTEMPTS_EXHAUSTED",
      remaining: 0,
    },
    {
      name: "antes de la apertura",
      changes: {
        publishedVersion: {
          ...publishedVersion,
          opensAt: after,
        },
      },
      expected: "NOT_YET_OPEN",
      remaining: 2,
    },
    {
      name: "apertura inclusiva",
      changes: {
        publishedVersion: {
          ...publishedVersion,
          opensAt: now,
        },
      },
      expected: "AVAILABLE",
      remaining: 2,
    },
    {
      name: "un milisegundo antes del cierre",
      changes: {
        publishedVersion: {
          ...publishedVersion,
          closesAt: after,
        },
      },
      expected: "AVAILABLE",
      remaining: 2,
    },
    {
      name: "cierre exclusivo",
      changes: {
        publishedVersion: {
          ...publishedVersion,
          closesAt: now,
        },
      },
      expected: "CLOSED",
      remaining: 2,
    },
    {
      name: "después del cierre",
      changes: {
        publishedVersion: {
          ...publishedVersion,
          closesAt: before,
        },
      },
      expected: "CLOSED",
      remaining: 2,
    },
    {
      name: "versión actual cerrada e intento histórico vigente",
      changes: {
        attemptsConsumed: 1,
        publishedVersion: {
          ...publishedVersion,
          closesAt: before,
        },
        openAttempt: { expiresAt: after },
      },
      expected: "RESUMABLE",
      remaining: 1,
    },
    {
      name: "versión actual futura e intento histórico vigente",
      changes: {
        attemptsConsumed: 1,
        publishedVersion: {
          ...publishedVersion,
          opensAt: after,
        },
        openAttempt: { expiresAt: after },
      },
      expected: "RESUMABLE",
      remaining: 1,
    },
    {
      name: "reducción de cupo conserva intento vigente",
      changes: {
        attemptsConsumed: 2,
        publishedVersion: {
          ...publishedVersion,
          maxAttempts: 1,
        },
        openAttempt: { expiresAt: after },
      },
      expected: "RESUMABLE",
      remaining: 0,
    },
    {
      name: "borrador no visible aunque exista intento",
      changes: {
        status: "DRAFT",
        attemptsConsumed: 1,
        openAttempt: { expiresAt: after },
      },
      expected: null,
      remaining: 0,
    },
  ];

  it.each(cases)("$name", ({ changes, expected, remaining }) => {
    const input = makeInput(changes);

    const result = evaluateAssessmentAvailability(input);

    if (expected === null) {
      expect(result).toBeNull();
      return;
    }

    expect(result).toEqual({
      availability: expected,
      attemptsConsumed: input.attemptsConsumed,
      remainingAttempts: remaining,
      canStart: expected === "AVAILABLE",
      canResume: expected === "RESUMABLE",
    });
  });

  it("no modifica los datos recibidos", () => {
    const input = makeInput({
      attemptsConsumed: 1,
      openAttempt: { expiresAt: after },
    });

    const original = JSON.stringify(input);

    evaluateAssessmentAvailability(input);

    expect(JSON.stringify(input)).toBe(original);
  });
});

describe("D1 - esquemas de validación", () => {
  const id = "11111111-1111-4111-8111-111111111111";

  it("acepta UUID de curso", () => {
    expect(
      studentCourseParamsSchema.safeParse({
        courseId: id,
      }).success,
    ).toBe(true);
  });

  it("acepta UUID de evaluación", () => {
    expect(
      studentAssessmentParamsSchema.safeParse({
        id,
      }).success,
    ).toBe(true);
  });

  it.each(["", "invalid", "123", null, undefined])(
    "rechaza UUID inválido: %s",
    (value) => {
      expect(
        studentCourseParamsSchema.safeParse({
          courseId: value,
        }).success,
      ).toBe(false);

      expect(
        studentAssessmentParamsSchema.safeParse({
          id: value,
        }).success,
      ).toBe(false);
    },
  );

  it("rechaza identificadores adicionales", () => {
    expect(
      studentAssessmentParamsSchema.safeParse({
        id,
        userId: id,
      }).success,
    ).toBe(false);
  });

  it("aplica paginación predeterminada", () => {
    expect(studentAssessmentListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
  });

  it("convierte parámetros HTTP a números", () => {
    expect(
      studentAssessmentListQuerySchema.parse({
        page: "2",
        pageSize: "50",
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
    });
  });

  it("acepta límites máximos", () => {
    expect(
      studentAssessmentListQuerySchema.safeParse({
        page: "1000000",
        pageSize: "100",
      }).success,
    ).toBe(true);
  });

  it.each([
    "0",
    "-1",
    "1.5",
    "1e2",
    "01",
    " 2 ",
    "",
    "Infinity",
    "NaN",
    "1000001",
    ["1", "2"],
    1,
    null,
  ])("rechaza página inválida: %s", (value) => {
    expect(
      studentAssessmentListQuerySchema.safeParse({
        page: value,
      }).success,
    ).toBe(false);
  });

  it("rechaza pageSize superior a 100", () => {
    expect(
      studentAssessmentListQuerySchema.safeParse({
        pageSize: "101",
      }).success,
    ).toBe(false);
  });

  it.each([
    "userId",
    "enrollmentId",
    "role",
    "status",
    "versionId",
    "rubric",
    "includeAnswers",
  ])("rechaza parámetro no autorizado: %s", (key) => {
    expect(
      studentAssessmentListQuerySchema.safeParse({
        [key]: id,
      }).success,
    ).toBe(false);
  });

  it("acepta detalle sin query", () => {
    expect(studentAssessmentDetailQuerySchema.safeParse({}).success).toBe(true);
  });

  it.each(["userId", "enrollmentId", "versionId", "page", "includeAnswers"])(
    "rechaza query de detalle: %s",
    (key) => {
      expect(
        studentAssessmentDetailQuerySchema.safeParse({
          [key]: id,
        }).success,
      ).toBe(false);
    },
  );
});
