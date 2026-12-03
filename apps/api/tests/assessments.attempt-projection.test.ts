import { describe, expect, it } from "vitest";
import {
  projectAttemptCreation,
  projectAttemptDetail,
  projectAttemptReplay,
} from "../src/modules/assessments/assessment.attempt-projection.js";
import {
  choiceOrderDigest,
  compareRankedChoices,
  orderAttemptOptions,
} from "../src/modules/assessments/assessment.attempt-order.js";

const IDS = {
  attempt: "11111111-1111-4111-8111-111111111111",
  question: "22222222-2222-4222-8222-222222222222",
  optionA: "33333333-3333-4333-8333-333333333331",
  optionB: "33333333-3333-4333-8333-333333333332",
  optionC: "33333333-3333-4333-8333-333333333333",
  assessment: "44444444-4444-4444-8444-444444444444",
  course: "55555555-5555-4555-8555-555555555555",
  enrollment: "66666666-6666-4666-8666-666666666666",
  version: "77777777-7777-4777-8777-777777777777",
  request: "88888888-8888-4888-8888-888888888888",
  other: "99999999-9999-4999-8999-999999999999",
};

function fixture() {
  return {
    context: {
      assessment: {
        id: IDS.assessment,
        courseId: IDS.course,
        scope: "UNIT",
        retention: "HIGHEST",
        status: "PUBLISHED",
        publishedVersionId: IDS.version,
        privateNote: "PRIVATE_ASSESSMENT",
      },
      enrollment: {
        id: IDS.enrollment,
        courseId: IDS.course,
      },
      serverNow: new Date("2026-11-30T16:00:00.000Z"),
    },

    attempt: {
      id: IDS.attempt,
      assessmentId: IDS.assessment,
      courseId: IDS.course,
      enrollmentId: IDS.enrollment,
      versionId: IDS.version,
      requestId: IDS.request,
      number: 1,
      revision: 1,
      state: "OPEN",
      startedAt: new Date("2026-11-30T15:30:00.000Z"),
      expiresAt: new Date("2026-11-30T17:00:00.000Z"),
      privateHash: "PRIVATE_ATTEMPT",
    },

    version: {
      id: IDS.version,
      assessmentId: IDS.assessment,
      number: 1,
      title: "Evaluación de Kaqchikel",
      instructions: "Selecciona la respuesta correcta.",
      passMark: "70.00",
      maxAttempts: 2,
      algorithm: "official-v1",
      sealedAt: new Date("2026-11-29T12:00:00.000Z"),
      opensAt: new Date("2026-11-30T15:00:00.000Z"),
      closesAt: new Date("2026-11-30T17:00:00.000Z"),
      solutionPolicy: "NEVER",
      releaseAt: null,
      privateHash: "PRIVATE_VERSION",
    },

    questions: [
      {
        id: IDS.question,
        versionId: IDS.version,
        type: "MULTIPLE_CHOICE",
        position: 0,
        prompt: "Achike rub'anikil?",
        mediaId: null as string | null,
        hasMediaSnapshot: false,
        pairCount: 0,

        rubric: {
          correctOptionKey: IDS.optionA,
        },

        feedback: "PRIVATE_FEEDBACK",
        weight: "1.0000",

        options: [
          {
            id: IDS.optionA,
            questionId: IDS.question,
            position: 0,
            label: "Ütz",
            isCorrect: true,
          },
          {
            id: IDS.optionB,
            questionId: IDS.question,
            position: 1,
            label: "Matyöx",
            isCorrect: false,
          },
          {
            id: IDS.optionC,
            questionId: IDS.question,
            position: 2,
            label: "Saqär",
            isCorrect: false,
          },
        ],
      },
    ],

    responses: [
      {
        attemptId: IDS.attempt,
        versionId: IDS.version,
        questionId: IDS.question,
        payload: {
          optionKey: IDS.optionB,
        },
        privateNote: "PRIVATE_RESPONSE",
      },
    ],
  };
}

describe("D2.3 - Proyección segura de intentos oficiales", () => {
  it("proyecta un intento vigente y resoluble", () => {
    const result = projectAttemptDetail(fixture());

    expect(result.attempt).toMatchObject({
      id: IDS.attempt,
      state: "OPEN",
      effectiveState: "OPEN",
      contentStatus: "RESOLVABLE",
      canResume: true,
    });

    expect(result.version.id).toBe(IDS.version);
    expect(result.version.passMark).toBe("70.00");
    expect(result.serverNow).toBe("2026-11-30T16:00:00.000Z");
  });

  it("respeta el vector normativo de ordenación SHA-256", () => {
    const result = projectAttemptDetail(fixture());

    expect(result.questions).toEqual([
      {
        id: IDS.question,
        type: "MULTIPLE_CHOICE",
        prompt: "Achike rub'anikil?",
        options: [
          { key: "c1", label: "Saqär" },
          { key: "c2", label: "Ütz" },
          { key: "c3", label: "Matyöx" },
        ],
      },
    ]);
  });

  it("convierte la respuesta propia a su clave pública", () => {
    const result = projectAttemptDetail(fixture());

    expect(result.responses).toEqual([
      {
        questionId: IDS.question,
        answer: {
          optionKey: "c3",
        },
      },
    ]);
  });

  it("excluye recursivamente información privada", () => {
    const result = projectAttemptDetail(fixture());
    const serialized = JSON.stringify(result);

    const forbidden = [
      "rubric",
      "correctOptionKey",
      "isCorrect",
      "feedback",
      "weight",
      "position",
      "optionId",
      "digest",
      "privateHash",
      "privateNote",
      "requestId",
      "enrollmentId",
      "courseId",
      "algorithm",
      "sealedAt",
      "mediaId",
      "hasMediaSnapshot",
      "pairCount",
      "payload",
    ];

    for (const field of forbidden) {
      expect(serialized).not.toContain(`"${field}"`);
    }

    expect(serialized).not.toContain("PRIVATE_");
    expect(serialized).not.toContain(IDS.optionA);
    expect(serialized).not.toContain(IDS.optionB);
    expect(serialized).not.toContain(IDS.optionC);
  });

  it("no modifica los objetos originales", () => {
    const input = fixture();
    const original = structuredClone(input);

    projectAttemptDetail(input);

    expect(input).toEqual(original);
  });

  it("mantiene el orden aunque cambie el array de entrada", () => {
    const input = fixture();
    const expected = projectAttemptDetail(input);

    input.questions[0]!.options.reverse();

    expect(projectAttemptDetail(input)).toEqual(expected);
  });

  it("mantiene el orden aunque cambie la respuesta correcta", () => {
    const input = fixture();
    const expected = projectAttemptDetail(input);

    input.questions[0]!.rubric.correctOptionKey = IDS.optionC;

    for (const option of input.questions[0]!.options) {
      option.isCorrect = option.id === IDS.optionC;
    }

    expect(projectAttemptDetail(input)).toEqual(expected);
  });

  it("devuelve respuestas vacías si todavía no existen", () => {
    const input = fixture();
    input.responses = [];

    const result = projectAttemptDetail(input);

    expect(result.responses).toEqual([]);
    expect(result.questions).not.toBeNull();
  });

  it("devuelve solo metadatos al alcanzar expiresAt", () => {
    const input = fixture();

    input.context.serverNow = new Date("2026-11-30T17:00:00.000Z");

    const result = projectAttemptDetail(input);

    expect(result.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "EXPIRED",
      contentStatus: "CLOSED",
      canResume: false,
    });

    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
    expect(input.attempt.state).toBe("OPEN");
  });

  it("devuelve solo metadatos para SUBMITTED", () => {
    const input = fixture();

    input.attempt.state = "SUBMITTED";
    input.attempt.revision = 2;

    const result = projectAttemptDetail(input);

    expect(result.attempt).toMatchObject({
      state: "SUBMITTED",
      effectiveState: "SUBMITTED",
      contentStatus: "CLOSED",
      canResume: false,
    });

    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
  });

  it("devuelve solo metadatos para EXPIRED persistido", () => {
    const input = fixture();

    input.attempt.state = "EXPIRED";
    input.attempt.revision = 2;
    input.context.serverNow = new Date("2026-11-30T18:00:00.000Z");

    const result = projectAttemptDetail(input);

    expect(result.attempt).toMatchObject({
      state: "EXPIRED",
      effectiveState: "EXPIRED",
      contentStatus: "CLOSED",
      canResume: false,
    });

    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
  });

  it("devuelve solo metadatos para un algoritmo no soportado", () => {
    const input = fixture();
    input.version.algorithm = "official-v2";

    const result = projectAttemptDetail(input);

    expect(result.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "OPEN",
      contentStatus: "UNSUPPORTED",
      canResume: false,
    });

    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
  });

  it("no expone preguntas con contenido multimedia no soportado", () => {
    const input = fixture();

    input.questions[0]!.mediaId = IDS.other;
    input.questions[0]!.hasMediaSnapshot = true;

    const result = projectAttemptDetail(input);

    expect(result.attempt.contentStatus).toBe("UNSUPPORTED");
    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
  });

  it("conserva las condiciones de la versión histórica", () => {
    const input = fixture();

    input.context.assessment.publishedVersionId = IDS.other;

    const result = projectAttemptDetail(input);

    expect(result.version.id).toBe(IDS.version);
    expect(result.attempt.versionId).toBe(IDS.version);
    expect(result.attempt.canResume).toBe(true);
  });

  it("permite consultar un intento vigente archivado", () => {
    const input = fixture();
    input.context.assessment.status = "ARCHIVED";

    const result = projectAttemptDetail(input);

    expect(result.attempt.canResume).toBe(true);
  });

  it("rechaza una respuesta perteneciente a otro intento", () => {
    const input = fixture();
    input.responses[0]!.attemptId = IDS.other;

    expect(() => projectAttemptDetail(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("rechaza una respuesta de otra versión", () => {
    const input = fixture();
    input.responses[0]!.versionId = IDS.other;

    expect(() => projectAttemptDetail(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("rechaza respuestas con preguntas inexistentes", () => {
    const input = fixture();
    input.responses[0]!.questionId = IDS.other;

    expect(() => projectAttemptDetail(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("rechaza respuestas con opciones inexistentes", () => {
    const input = fixture();
    input.responses[0]!.payload.optionKey = IDS.other;

    expect(() => projectAttemptDetail(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("rechaza respuestas duplicadas", () => {
    const input = fixture();

    input.responses.push(structuredClone(input.responses[0]!));

    expect(() => projectAttemptDetail(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("proyecta la creación sin incluir preguntas ni respuestas", () => {
    const result = projectAttemptCreation(fixture());

    expect(result.outcome).toBe("CREATED");
    expect(result.attempt.canResume).toBe(true);

    expect(result).not.toHaveProperty("questions");
    expect(result).not.toHaveProperty("responses");
  });

  it("proyecta el replay sin incluir preguntas ni respuestas", () => {
    const result = projectAttemptReplay(fixture());

    expect(result.outcome).toBe("REPLAYED");
    expect(result.attempt.id).toBe(IDS.attempt);

    expect(result).not.toHaveProperty("questions");
    expect(result).not.toHaveProperty("responses");
  });

  it("rechaza la creación de contenido incompatible", () => {
    const input = fixture();
    input.version.algorithm = "official-v2";

    expect(() => projectAttemptCreation(input)).toThrow(
      "No fue posible verificar la integridad del intento.",
    );
  });

  it("admite una creación cuyo plazo acaba de vencer", () => {
    const input = fixture();

    input.context.serverNow = new Date("2026-11-30T17:00:00.000Z");

    const result = projectAttemptCreation(input);

    expect(result.outcome).toBe("CREATED");

    expect(result.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "EXPIRED",
      contentStatus: "CLOSED",
      canResume: false,
    });
  });
});

describe("D2.3 - Algoritmo normativo official-choice-order-v1", () => {
  it("reproduce los tres digests SHA-256 normativos", () => {
    const vectors = [
      {
        optionId: IDS.optionA,
        expected:
          "1f0fd0df25a5a1a81312452eac7ca540e68a2d602f4b38f539647cfc2f5de03b",
      },
      {
        optionId: IDS.optionB,
        expected:
          "4497f8fd6950cd0eb8c53dd86b968101eab992540813f83cb0f8d0dcd293e18e",
      },
      {
        optionId: IDS.optionC,
        expected:
          "1715dc0f82a47d991f3f17cc774626ef1c6dcccc65fda710bde2512c8123472d",
      },
    ];

    for (const vector of vectors) {
      const digest = choiceOrderDigest(
        IDS.attempt,
        IDS.question,
        vector.optionId,
      );

      expect(Buffer.isBuffer(digest)).toBe(true);
      expect(digest.length).toBe(32);
      expect(digest.toString("hex")).toBe(vector.expected);
    }
  });

  it("canonicaliza UUID con letras mayúsculas", () => {
    const attemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    const questionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const optionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    const lowercase = choiceOrderDigest(attemptId, questionId, optionId);

    const uppercase = choiceOrderDigest(
      attemptId.toUpperCase(),
      questionId.toUpperCase(),
      optionId.toUpperCase(),
    );

    expect(uppercase.equals(lowercase)).toBe(true);
  });

  it("rechaza UUID inválidos en cualquiera de las entradas", () => {
    expect(() =>
      choiceOrderDigest("INVALID", IDS.question, IDS.optionA),
    ).toThrow();

    expect(() =>
      choiceOrderDigest(IDS.attempt, "INVALID", IDS.optionA),
    ).toThrow();

    expect(() =>
      choiceOrderDigest(IDS.attempt, IDS.question, "INVALID"),
    ).toThrow();
  });

  it("compara los digests como bytes sin signo", () => {
    const lower = {
      digest: Buffer.alloc(32, 0x7f),
      optionId: IDS.optionC,
    };

    const higher = {
      digest: Buffer.alloc(32, 0x80),
      optionId: IDS.optionA,
    };

    expect(compareRankedChoices(lower, higher)).toBeLessThan(0);

    expect(compareRankedChoices(higher, lower)).toBeGreaterThan(0);
  });

  it("desempata digests iguales mediante los bytes del UUID", () => {
    const digest = Buffer.alloc(32, 0xab);

    const a = {
      digest: Buffer.from(digest),
      optionId: IDS.optionA,
    };

    const b = {
      digest: Buffer.from(digest),
      optionId: IDS.optionB,
    };

    expect(compareRankedChoices(a, b)).toBeLessThan(0);

    expect(compareRankedChoices(b, a)).toBeGreaterThan(0);

    expect(compareRankedChoices(a, a)).toBe(0);
  });

  it("rechaza digests que no contienen 32 bytes", () => {
    expect(() =>
      compareRankedChoices(
        {
          digest: Buffer.alloc(31),
          optionId: IDS.optionA,
        },
        {
          digest: Buffer.alloc(32),
          optionId: IDS.optionB,
        },
      ),
    ).toThrow("No fue posible verificar la integridad del intento.");
  });

  it("no utiliza etiquetas ni posiciones para determinar el orden", () => {
    const input = fixture();
    const options = input.questions[0]!.options;

    const original = orderAttemptOptions(IDS.attempt, IDS.question, options);

    const modifiedOptions = options.map((option, index) => ({
      ...option,
      label: `Nueva etiqueta ${index}`,
      position: 10 - index,
    }));

    const modified = orderAttemptOptions(
      IDS.attempt,
      IDS.question,
      modifiedOptions,
    );

    const mapping = (items: ReturnType<typeof orderAttemptOptions>) =>
      items.map(({ optionId, key }) => ({
        optionId,
        key,
      }));

    expect(mapping(modified)).toEqual(mapping(original));

    for (const option of modified) {
      expect(option.label).toBe(
        modifiedOptions.find((item) => item.id === option.optionId)?.label,
      );
    }
  });

  it("mantiene estabilidad entre ejecuciones sin mutar entradas", () => {
    const input = fixture();
    const options = input.questions[0]!.options;
    const original = structuredClone(options);

    const expected = orderAttemptOptions(IDS.attempt, IDS.question, options);

    for (let i = 0; i < 10; i++) {
      expect(orderAttemptOptions(IDS.attempt, IDS.question, options)).toEqual(
        expected,
      );
    }

    expect(options).toEqual(original);
  });

  it("rechaza UUID duplicados con distinta capitalización", () => {
    const optionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(() =>
      orderAttemptOptions(IDS.attempt, IDS.question, [
        {
          id: optionId,
          label: "Ütz",
        },
        {
          id: optionId.toUpperCase(),
          label: "Matyöx",
        },
      ]),
    ).toThrow("No fue posible verificar la integridad del intento.");
  });
});

describe("D2.3 - Protección adicional de la proyección", () => {
  it("no entrega contenido parcial de una evaluación mixta", () => {
    const input = fixture();

    input.questions.push({
      ...input.questions[0]!,
      id: IDS.other,
      type: "WRITING",
      position: 1,
      options: [],
    });

    const result = projectAttemptDetail(input);

    expect(result.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "OPEN",
      contentStatus: "UNSUPPORTED",
      canResume: false,
    });

    expect(result.questions).toBeNull();
    expect(result.responses).toBeNull();
  });

  it("rechaza claves públicas en respuestas privadas persistidas", () => {
    const input = fixture();

    input.responses[0]!.payload.optionKey = "c1";

    expect(() => projectAttemptDetail(input)).toThrow(
      expect.objectContaining({
        code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
        statusCode: 500,
        details: undefined,
      }),
    );
  });

  it("rechaza propiedades privadas adicionales en el payload histórico", () => {
    const input = fixture();

    const corrupted = {
      ...input,
      responses: [
        {
          ...input.responses[0]!,
          payload: {
            ...input.responses[0]!.payload,
            correct: true,
            rubric: "SECRET_RUBRIC",
          },
        },
      ],
    };

    expect(() => projectAttemptDetail(corrupted)).toThrow(
      expect.objectContaining({
        code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
        statusCode: 500,
        details: undefined,
        message: "No fue posible verificar la integridad del intento.",
      }),
    );
  });
});
