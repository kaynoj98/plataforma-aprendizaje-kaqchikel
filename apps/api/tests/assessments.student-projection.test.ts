import { describe, expect, it } from "vitest";

import { Prisma } from "../src/generated/prisma/client.js";

import {
  studentVersionSelect,
  studentAssessmentSelect,
  toStudentAssessmentDto,
  type StudentAssessmentRow,
} from "../src/modules/assessments/assessment.student-projection.js";

const assessmentId = "11111111-1111-4111-8111-111111111111";
const courseId = "22222222-2222-4222-8222-222222222222";
const levelId = "33333333-3333-4333-8333-333333333333";
const unitId = "44444444-4444-4444-8444-444444444444";
const enrollmentId = "55555555-5555-4555-8555-555555555555";
const versionId = "66666666-6666-4666-8666-666666666666";
const historicalVersionId = "77777777-7777-4777-8777-777777777777";
const attemptId = "88888888-8888-4888-8888-888888888888";

const now = new Date("2026-11-30T19:00:00.000Z");
const before = new Date("2026-11-30T18:00:00.000Z");
const after = new Date("2026-11-30T20:00:00.000Z");

type VersionRow = NonNullable<StudentAssessmentRow["publishedVersion"]>;

type AttemptRow = StudentAssessmentRow["attempts"][number];

function makeVersion(changes: Partial<VersionRow> = {}): VersionRow {
  return {
    id: versionId,
    assessmentId,
    number: 2,
    title: "Evaluación de Kaqchikel",
    instructions: "Selecciona la respuesta correcta.",
    passMark: new Prisma.Decimal("70"),
    maxAttempts: 2,
    opensAt: null,
    closesAt: null,
    solutionPolicy: "NEVER",
    releaseAt: null,
    sealedAt: before,
    ...changes,
  };
}

function makeAttempt(changes: Partial<AttemptRow> = {}): AttemptRow {
  return {
    id: attemptId,
    number: 1,
    versionId: historicalVersionId,
    revision: 3,
    startedAt: before,
    expiresAt: after,

    version: makeVersion({
      id: historicalVersionId,
      number: 1,
      title: "Versión histórica",
      maxAttempts: 3,
      closesAt: after,
    }),

    ...changes,
  };
}

function makeRow(
  changes: Partial<StudentAssessmentRow> = {},
): StudentAssessmentRow {
  return {
    id: assessmentId,
    courseId,
    levelId,
    unitId,
    scope: "UNIT",
    status: "PUBLISHED",
    retention: "HIGHEST",
    publishedVersionId: versionId,
    publishedVersion: makeVersion(),
    attempts: [],
    _count: { attempts: 0 },
    ...changes,
  };
}

describe("D1 - selección segura de Prisma", () => {
  it("selecciona exclusivamente campos permitidos de versión", () => {
    expect(studentVersionSelect).toEqual({
      id: true,
      assessmentId: true,
      number: true,
      title: true,
      instructions: true,
      passMark: true,
      maxAttempts: true,
      opensAt: true,
      closesAt: true,
      solutionPolicy: true,
      releaseAt: true,
      sealedAt: true,
    });
  });

  it("no selecciona borradores ni autor administrativo", () => {
    const select = studentAssessmentSelect(enrollmentId);

    expect(select).not.toHaveProperty("versions");
    expect(select).not.toHaveProperty("author");
    expect(select).not.toHaveProperty("authorId");
    expect(select).not.toHaveProperty("revision");
  });

  it("selecciona únicamente intentos OPEN de la inscripción", () => {
    const select = studentAssessmentSelect(enrollmentId);

    expect(select.attempts.where).toEqual({
      enrollmentId,
      state: "OPEN",
    });

    expect(select.attempts.take).toBe(2);
  });

  it("cuenta todos los intentos históricos propios", () => {
    const select = studentAssessmentSelect(enrollmentId);

    expect(select._count.select.attempts).toEqual({
      where: { enrollmentId },
    });
  });

  it("no selecciona respuestas ni entregas del intento", () => {
    const select = studentAssessmentSelect(enrollmentId);

    expect(select.attempts.select).not.toHaveProperty("responses");

    expect(select.attempts.select).not.toHaveProperty("submission");

    expect(select.attempts.select).not.toHaveProperty("requestId");
  });
});

describe("D1 - proyección de DTO estudiantil", () => {
  it("proyecta una evaluación publicada disponible", () => {
    const result = toStudentAssessmentDto(makeRow(), now);

    expect(result).toEqual({
      id: assessmentId,
      courseId,
      levelId,
      unitId,
      scope: "UNIT",
      status: "PUBLISHED",
      retention: "HIGHEST",

      publishedVersion: {
        id: versionId,
        number: 2,
        title: "Evaluación de Kaqchikel",
        instructions: "Selecciona la respuesta correcta.",
        passMark: "70.00",
        maxAttempts: 2,
        opensAt: null,
        closesAt: null,
        solutionPolicy: "NEVER",
        releaseAt: null,
      },

      attemptsConsumed: 0,
      remainingAttempts: 2,
      availability: "AVAILABLE",
      canStart: true,
      canResume: false,
      resumableAttempt: null,
    });
  });

  it("convierte fechas a ISO 8601 y umbral a decimal", () => {
    const row = makeRow({
      publishedVersion: makeVersion({
        passMark: new Prisma.Decimal("70.50"),
        opensAt: before,
        closesAt: after,
        solutionPolicy: "AFTER_RELEASE",
        releaseAt: after,
      }),
    });

    const result = toStudentAssessmentDto(row, now);

    expect(result?.publishedVersion).toMatchObject({
      passMark: "70.50",
      opensAt: before.toISOString(),
      closesAt: after.toISOString(),
      releaseAt: after.toISOString(),
      solutionPolicy: "AFTER_RELEASE",
    });
  });

  it("conserva el cupo consumido entre versiones", () => {
    const result = toStudentAssessmentDto(
      makeRow({
        _count: { attempts: 3 },
      }),
      now,
    );

    expect(result).toMatchObject({
      attemptsConsumed: 3,
      remainingAttempts: 0,
      availability: "ATTEMPTS_EXHAUSTED",
      canStart: false,
      canResume: false,
    });
  });

  it("conserva las condiciones del intento histórico", () => {
    const result = toStudentAssessmentDto(
      makeRow({
        attempts: [makeAttempt()],
        _count: { attempts: 1 },
      }),
      now,
    );

    expect(result?.publishedVersion.id).toBe(versionId);

    expect(result?.publishedVersion.maxAttempts).toBe(2);

    expect(result?.resumableAttempt).toEqual({
      id: attemptId,
      number: 1,
      state: "OPEN",
      versionId: historicalVersionId,
      revision: 3,
      startedAt: before.toISOString(),
      expiresAt: after.toISOString(),

      version: {
        id: historicalVersionId,
        number: 1,
        title: "Versión histórica",
        instructions: "Selecciona la respuesta correcta.",
        passMark: "70.00",
        maxAttempts: 3,
        opensAt: null,
        closesAt: after.toISOString(),
        solutionPolicy: "NEVER",
        releaseAt: null,
      },
    });

    expect(result?.availability).toBe("RESUMABLE");
    expect(result?.canStart).toBe(false);
    expect(result?.canResume).toBe(true);
  });

  it("permite reanudar un intento de evaluación archivada", () => {
    const result = toStudentAssessmentDto(
      makeRow({
        status: "ARCHIVED",
        attempts: [makeAttempt()],
        _count: { attempts: 1 },
      }),
      now,
    );

    expect(result).toMatchObject({
      status: "ARCHIVED",
      availability: "RESUMABLE",
      canStart: false,
      canResume: true,
    });
  });

  it("oculta un intento OPEN cuyo plazo ya venció", () => {
    const result = toStudentAssessmentDto(
      makeRow({
        attempts: [makeAttempt({ expiresAt: before })],
        _count: { attempts: 1 },
      }),
      now,
    );

    expect(result).toMatchObject({
      attemptsConsumed: 1,
      remainingAttempts: 1,
      availability: "AVAILABLE",
      resumableAttempt: null,
    });
  });

  it("oculta una evaluación archivada sin intento vigente", () => {
    expect(
      toStudentAssessmentDto(makeRow({ status: "ARCHIVED" }), now),
    ).toBeNull();
  });

  it("oculta una evaluación DRAFT", () => {
    expect(
      toStudentAssessmentDto(
        makeRow({
          status: "DRAFT",
          publishedVersion: null,
          publishedVersionId: null,
        }),
        now,
      ),
    ).toBeNull();
  });

  it.each(["COURSE", "LEVEL"] as const)(
    "excluye el alcance no soportado %s",
    (scope) => {
      expect(toStudentAssessmentDto(makeRow({ scope }), now)).toBeNull();
    },
  );

  it("excluye la conservación LATEST fuera del piloto", () => {
    expect(
      toStudentAssessmentDto(makeRow({ retention: "LATEST" }), now),
    ).toBeNull();
  });

  it("descarta propiedades privadas incluso si llegan accidentalmente", () => {
    const version = Object.assign(makeVersion(), {
      rubric: "PRIVATE_RUBRIC",
      questions: ["PRIVATE_QUESTION"],
      feedback: "PRIVATE_FEEDBACK",
      mediaSnapshot: "PRIVATE_MEDIA",
      correctOptionKey: "PRIVATE_CORRECT_OPTION",
    });

    const attempt = Object.assign(makeAttempt(), {
      responses: ["PRIVATE_RESPONSE"],
      requestId: "PRIVATE_REQUEST",
      submission: "PRIVATE_SUBMISSION",
    });

    const row = Object.assign(
      makeRow({
        publishedVersion: version,
        attempts: [attempt],
        _count: { attempts: 1 },
      }),
      {
        authorId: "PRIVATE_AUTHOR",
        draftVersion: "PRIVATE_DRAFT",
      },
    );

    const result = toStudentAssessmentDto(row, now);

    expect(result).not.toBeNull();
    expect(result?.resumableAttempt).not.toBeNull();

    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("PRIVATE_");

    for (const key of [
      "rubric",
      "questions",
      "feedback",
      "mediaSnapshot",
      "correctOptionKey",
      "responses",
      "requestId",
      "submission",
      "authorId",
      "draftVersion",
      "sealedAt",
      "assessmentId",
    ]) {
      expect(serialized).not.toContain(`"${key}":`);
    }
  });

  it("no modifica la fila recibida", () => {
    const row = makeRow({
      attempts: [makeAttempt()],
      _count: { attempts: 1 },
    });

    const original = JSON.stringify(row);

    toStudentAssessmentDto(row, now);

    expect(JSON.stringify(row)).toBe(original);
  });
});

describe("D1 - integridad de la proyección", () => {
  const invalidSources: {
    name: string;
    changes: Partial<StudentAssessmentRow>;
  }[] = [
    {
      name: "versión publicada inexistente",
      changes: { publishedVersion: null },
    },
    {
      name: "versión publicada sin sellar",
      changes: {
        publishedVersion: makeVersion({
          sealedAt: null,
        }),
      },
    },
    {
      name: "versión de otra evaluación",
      changes: {
        publishedVersion: makeVersion({
          assessmentId: courseId,
        }),
      },
    },
    {
      name: "puntero publicado inconsistente",
      changes: {
        publishedVersionId: historicalVersionId,
      },
    },
    {
      name: "nivel inexistente",
      changes: { levelId: null },
    },
    {
      name: "unidad inexistente",
      changes: { unitId: null },
    },
  ];

  it.each(invalidSources)("rechaza $name", ({ changes }) => {
    expect(() => toStudentAssessmentDto(makeRow(changes), now)).toThrow(
      "STUDENT_ASSESSMENT_INVALID_SOURCE",
    );
  });

  it("rechaza múltiples intentos OPEN", () => {
    expect(() =>
      toStudentAssessmentDto(
        makeRow({
          attempts: [makeAttempt(), makeAttempt()],
          _count: { attempts: 2 },
        }),
        now,
      ),
    ).toThrow("STUDENT_ASSESSMENT_MULTIPLE_OPEN_ATTEMPTS");
  });

  it.each(["unsealed", "foreign", "mismatch"] as const)(
    "rechaza versión histórica inválida: %s",
    (kind) => {
      const version = makeVersion({
        id: historicalVersionId,
        number: 1,

        ...(kind === "unsealed" ? { sealedAt: null } : {}),

        ...(kind === "foreign" ? { assessmentId: courseId } : {}),

        ...(kind === "mismatch" ? { id: versionId } : {}),
      });

      expect(() =>
        toStudentAssessmentDto(
          makeRow({
            attempts: [makeAttempt({ version })],
            _count: { attempts: 1 },
          }),
          now,
        ),
      ).toThrow("STUDENT_ASSESSMENT_INVALID_ATTEMPT");
    },
  );
});
