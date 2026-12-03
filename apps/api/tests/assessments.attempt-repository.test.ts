import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ======================================================
// CLIENTE PRISMA SIMULADO
// ======================================================

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),

  tx: {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),

    assessmentAttempt: {
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },

    assessmentVersion: {
      findFirst: vi.fn(),
    },

    assessmentOption: {
      findMany: vi.fn(),
    },

    assessmentResponse: {
      findMany: vi.fn(),
    },
  },
}));

// ======================================================
// SUSTITUCIÓN DEL CLIENTE REAL
// ======================================================

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

// ======================================================
// PROTECCIÓN ADICIONAL CONTRA ACCESO REAL A POSTGRESQL
// ======================================================

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: " +
      "No se permite inicializar el adaptador PostgreSQL " +
      "durante las pruebas simuladas de D2.4.",
  );
});

// ======================================================
// IMPORTACIÓN DE LOS REPOSITORIOS
// ======================================================

import { assessmentAttemptReadRepository } from "../src/modules/assessments/assessment.attempt-read-repository.js";

import { assessmentAttemptRepository } from "../src/modules/assessments/assessment.attempt-repository.js";

// ======================================================
// VERIFICACIÓN OBLIGATORIA DEL AISLAMIENTO
// ======================================================

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: " +
        "El cliente Prisma no está correctamente simulado.",
    );
  }
});

// ======================================================
// IDENTIFICADORES SINTÉTICOS
// ======================================================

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
  actor: "99999999-9999-4999-8999-999999999999",
  other: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

function fixture() {
  return {
    now: new Date("2026-11-30T16:00:00.000Z"),

    row: {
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

      assessment: {
        id: IDS.assessment,
        courseId: IDS.course,
        scope: "UNIT",
        retention: "HIGHEST",
        status: "PUBLISHED",
        publishedVersionId: IDS.version,
      },

      enrollment: {
        id: IDS.enrollment,
        courseId: IDS.course,
      },

      version: {
        id: IDS.version,
        assessmentId: IDS.assessment,
        number: 1,
        title: "Evaluación de Kaqchikel",
        instructions: "Selecciona una opción.",

        // Simula el comportamiento de Prisma.Decimal.
        passMark: {
          toString: () => "70",
        },

        maxAttempts: 2,
        algorithm: "official-v1",

        sealedAt: new Date("2026-11-29T12:00:00.000Z"),

        opensAt: new Date("2026-11-30T15:00:00.000Z"),

        closesAt: new Date("2026-11-30T17:00:00.000Z"),

        solutionPolicy: "NEVER",
        releaseAt: null,
      },
    },

    questions: [
      {
        id: IDS.question,
        versionId: IDS.version,
        type: "MULTIPLE_CHOICE",
        position: 0,
        prompt: "¿Ütz awäch?",
        mediaId: null as string | null,
        hasMediaSnapshot: false,
        pairCount: 0,
      },
    ],

    options: [
      {
        id: IDS.optionA,
        questionId: IDS.question,
        position: 0,
        label: "Ütz",
      },
      {
        id: IDS.optionB,
        questionId: IDS.question,
        position: 1,
        label: "Matyöx",
      },
      {
        id: IDS.optionC,
        questionId: IDS.question,
        position: 2,
        label: "Saqär",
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
      },
    ],
  };
}

type Fixture = ReturnType<typeof fixture>;

// ======================================================
// CONFIGURACIÓN DE MOCKS
// ======================================================

function configure(f: Fixture) {
  mocks.tx.$queryRaw
    .mockResolvedValueOnce([{ now: f.now }])
    .mockResolvedValueOnce(f.questions);

  mocks.tx.assessmentAttempt.findFirst.mockResolvedValue(f.row);

  mocks.tx.assessmentOption.findMany.mockResolvedValue(f.options);

  mocks.tx.assessmentResponse.findMany.mockResolvedValue(f.responses);
}

function detail() {
  return assessmentAttemptReadRepository.detail(IDS.attempt, IDS.actor);
}

function sqlText(parts: readonly string[]) {
  return parts.join("?").replace(/\s+/g, " ").trim();
}

function expectIntegrity() {
  return expect.objectContaining({
    code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
    statusCode: 500,
    message: "No fue posible verificar la integridad del intento.",
  });
}

function expectNoContentQueries() {
  expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(1);

  expect(mocks.tx.assessmentOption.findMany).not.toHaveBeenCalled();

  expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.transaction.mockImplementation(
    async (work: (tx: typeof mocks.tx) => Promise<unknown>) => work(mocks.tx),
  );

  mocks.tx.$executeRaw.mockResolvedValue(0);
});

// ======================================================
// TRANSACCIÓN Y AUTORIZACIÓN
// ======================================================

describe("D2.4 - Transacción y autorización GET", () => {
  it("utiliza RepeatableRead y activa READ ONLY antes de consultar", async () => {
    configure(fixture());

    await detail();

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "RepeatableRead",
    });

    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(1);

    expect(sqlText(mocks.tx.$executeRaw.mock.calls[0]![0])).toBe(
      "SET TRANSACTION READ ONLY",
    );

    expect(mocks.tx.$executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.tx.$queryRaw.mock.invocationCallOrder[0]!,
    );

    expect(mocks.tx.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.tx.assessmentAttempt.findFirst.mock.invocationCallOrder[0]!,
    );
  });

  it("obtiene el reloj de PostgreSQL con precisión de milisegundos", async () => {
    configure(fixture());

    await detail();

    const sql = sqlText(mocks.tx.$queryRaw.mock.calls[0]![0]);

    expect(sql).toContain("date_trunc(");
    expect(sql).toContain("'milliseconds'");
    expect(sql).toContain("clock_timestamp()");
  });

  it("filtra propietario, cuenta activa y jerarquía publicada", async () => {
    configure(fixture());

    await detail();

    expect(mocks.tx.assessmentAttempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: IDS.attempt,

          enrollment: {
            is: {
              userId: IDS.actor,
              user: {
                is: {
                  role: "USER",
                  status: "ACTIVE",
                },
              },
            },
          },

          assessment: {
            is: {
              scope: "UNIT",
              retention: "HIGHEST",

              status: {
                in: ["PUBLISHED", "ARCHIVED"],
              },

              course: {
                is: {
                  status: "PUBLISHED",
                  deletedAt: null,
                },
              },

              level: {
                is: {
                  status: "PUBLISHED",
                  deletedAt: null,
                },
              },

              unit: {
                is: {
                  status: "PUBLISHED",
                  deletedAt: null,
                },
              },
            },
          },
        },
      }),
    );
  });

  it("devuelve null si el intento no es accesible", async () => {
    configure(fixture());

    mocks.tx.assessmentAttempt.findFirst.mockResolvedValue(null);

    await expect(detail()).resolves.toBeNull();

    expectNoContentQueries();
  });

  it("no adquiere bloqueos de escritura durante GET", async () => {
    configure(fixture());

    await detail();

    for (const call of mocks.tx.$queryRaw.mock.calls) {
      const sql = sqlText(call[0]);

      expect(sql).not.toMatch(
        /\bFOR\s+(?:UPDATE|SHARE|NO\s+KEY\s+UPDATE|KEY\s+SHARE)\b/i,
      );

      expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
    }

    // La única instrucción executeRaw autorizada
    // corresponde a SET TRANSACTION READ ONLY.

    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

// ======================================================
// CONTENIDO Y PROYECCIÓN
// ======================================================

describe("D2.4 - Lectura histórica y proyección", () => {
  it("recupera un intento vigente con opciones y respuestas propias", async () => {
    configure(fixture());

    const result = await detail();

    expect(result?.attempt).toMatchObject({
      id: IDS.attempt,
      versionId: IDS.version,
      state: "OPEN",
      effectiveState: "OPEN",
      contentStatus: "RESOLVABLE",
      canResume: true,
    });

    expect(result?.version.passMark).toBe("70.00");

    expect(result?.questions).toEqual([
      {
        id: IDS.question,
        type: "MULTIPLE_CHOICE",
        prompt: "¿Ütz awäch?",
        options: [
          { key: "c1", label: "Saqär" },
          { key: "c2", label: "Ütz" },
          { key: "c3", label: "Matyöx" },
        ],
      },
    ]);

    expect(result?.responses).toEqual([
      {
        questionId: IDS.question,
        answer: {
          optionKey: "c3",
        },
      },
    ]);
  });

  it("consulta la versión histórica aunque exista una publicación nueva", async () => {
    const f = fixture();

    f.row.assessment.publishedVersionId = IDS.other;

    configure(f);

    const result = await detail();

    expect(result?.version.id).toBe(IDS.version);

    expect(result?.attempt.versionId).toBe(IDS.version);

    // El parámetro SQL debe ser la versión histórica.

    expect(mocks.tx.$queryRaw.mock.calls[1]![1]).toBe(IDS.version);
  });

  it("permite recuperar un intento propio archivado", async () => {
    const f = fixture();

    f.row.assessment.status = "ARCHIVED";

    configure(f);

    const result = await detail();

    expect(result?.attempt.canResume).toBe(true);
  });

  it("selecciona señales multimedia sin recuperar información reservada", async () => {
    configure(fixture());

    await detail();

    const sql = sqlText(mocks.tx.$queryRaw.mock.calls[1]![0]);

    expect(sql).toContain("q.media_snapshot IS NOT NULL");

    expect(sql).toContain("assessment_matching_pairs");

    expect(sql).toContain("COUNT(*)");
    expect(sql).toContain("LIMIT 51");

    expect(sql).not.toMatch(
      /\b(rubric|feedback|weight|term|translation|object_key)\b/i,
    );

    expect(sql).not.toMatch(/SELECT\s+(?:\w+\.)?\*/i);
  });

  it("selecciona exclusivamente los campos permitidos de las opciones", async () => {
    configure(fixture());

    await detail();

    expect(mocks.tx.assessmentOption.findMany).toHaveBeenCalledWith({
      where: {
        questionId: {
          in: [IDS.question],
        },
      },

      select: {
        id: true,
        questionId: true,
        position: true,
        label: true,
      },

      orderBy: [{ questionId: "asc" }, { position: "asc" }, { id: "asc" }],
    });
  });

  it("consulta respuestas únicamente del intento propio", async () => {
    configure(fixture());

    await detail();

    expect(mocks.tx.assessmentResponse.findMany).toHaveBeenCalledWith({
      where: {
        attemptId: IDS.attempt,
      },

      select: {
        attemptId: true,
        versionId: true,
        questionId: true,
        payload: true,
      },

      take: 51,
    });
  });

  it("no expone identificadores internos ni payload privado", async () => {
    configure(fixture());

    const result = await detail();
    const serialized = JSON.stringify(result);

    for (const value of [
      IDS.optionA,
      IDS.optionB,
      IDS.optionC,
      IDS.enrollment,
      IDS.request,
      IDS.course,
    ]) {
      expect(serialized).not.toContain(value);
    }

    for (const field of [
      "rubric",
      "feedback",
      "weight",
      "optionId",
      "position",
      "payload",
      "requestId",
      "enrollmentId",
      "mediaSnapshot",
      "sealedAt",
      "algorithm",
    ]) {
      expect(serialized).not.toContain(`"${field}"`);
    }
  });
});

// ======================================================
// ESTADOS SIN CONTENIDO
// ======================================================

describe("D2.4 - Recuperación de metadatos", () => {
  it("OPEN vencido no consulta preguntas ni respuestas", async () => {
    const f = fixture();

    f.now = new Date("2026-11-30T17:00:00.000Z");

    configure(f);

    const result = await detail();

    expect(result?.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "EXPIRED",
      contentStatus: "CLOSED",
      canResume: false,
    });

    expect(result?.questions).toBeNull();
    expect(result?.responses).toBeNull();

    expectNoContentQueries();
  });

  it.each(["SUBMITTED", "EXPIRED"])(
    "%s archivado devuelve exclusivamente metadatos",
    async (state) => {
      const f = fixture();

      f.row.state = state;
      f.row.revision = 2;
      f.row.assessment.status = "ARCHIVED";

      f.now = new Date("2026-11-30T18:00:00.000Z");

      configure(f);

      const result = await detail();

      expect(result?.attempt).toMatchObject({
        state,
        effectiveState: state,
        contentStatus: "CLOSED",
        canResume: false,
      });

      expect(result?.questions).toBeNull();
      expect(result?.responses).toBeNull();

      expectNoContentQueries();
    },
  );

  it("OPEN incompatible no recupera payloads de respuestas", async () => {
    const f = fixture();

    f.row.version.algorithm = "official-v2";

    configure(f);

    const result = await detail();

    expect(result?.attempt).toMatchObject({
      state: "OPEN",
      effectiveState: "OPEN",
      contentStatus: "UNSUPPORTED",
      canResume: false,
    });

    expect(result?.questions).toBeNull();
    expect(result?.responses).toBeNull();

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();
  });

  it("contenido multimedia no soportado devuelve solo metadatos", async () => {
    const f = fixture();

    f.questions[0]!.mediaId = IDS.other;
    f.questions[0]!.hasMediaSnapshot = true;

    configure(f);

    const result = await detail();

    expect(result?.attempt.contentStatus).toBe("UNSUPPORTED");

    expect(result?.questions).toBeNull();
    expect(result?.responses).toBeNull();

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();
  });
});

// ======================================================
// INTEGRIDAD Y FALLOS
// ======================================================

describe("D2.4 - Integridad del repositorio GET", () => {
  it.each([
    {
      scenario: "consulta sin filas",
      rows: [],
    },
    {
      scenario: "fecha inválida",
      rows: [{ now: new Date(NaN) }],
    },
  ])("rechaza un reloj SQL inválido: $scenario", async ({ rows }) => {
    mocks.tx.$queryRaw.mockResolvedValueOnce(rows);

    await expect(detail()).rejects.toMatchObject({
      code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
      statusCode: 500,
    });

    expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();
  });

  it("rechaza una versión histórica que no corresponde al intento", async () => {
    const f = fixture();

    f.row.version.id = IDS.other;

    configure(f);

    await expect(detail()).rejects.toThrow(expectIntegrity());

    expectNoContentQueries();
  });

  it.each([0, 51])(
    "rechaza una cantidad inválida de preguntas: %s",
    async (count) => {
      const f = fixture();

      f.questions = Array.from({ length: count }, () => ({
        ...f.questions[0]!,
      }));

      configure(f);

      await expect(detail()).rejects.toThrow(expectIntegrity());

      expect(mocks.tx.assessmentOption.findMany).not.toHaveBeenCalled();

      expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();
    },
  );

  it("rechaza una opción que no pertenece a las preguntas recuperadas", async () => {
    const f = fixture();

    f.options[0]!.questionId = IDS.other;

    configure(f);

    await expect(detail()).rejects.toThrow(expectIntegrity());

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();
  });

  it("rechaza una respuesta perteneciente a otro intento", async () => {
    const f = fixture();

    f.responses[0]!.attemptId = IDS.other;

    configure(f);

    await expect(detail()).rejects.toThrow(expectIntegrity());
  });

  it("no continúa si falla la activación de READ ONLY", async () => {
    const failure = new Error("SIMULATED_READ_ONLY_FAILURE");

    mocks.tx.$executeRaw.mockRejectedValueOnce(failure);

    await expect(detail()).rejects.toBe(failure);

    expect(mocks.tx.$queryRaw).not.toHaveBeenCalled();

    expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();
  });

  it("propaga un fallo técnico sin fabricar un DTO exitoso", async () => {
    configure(fixture());

    const failure = new Error("SIMULATED_DATABASE_FAILURE");

    mocks.tx.assessmentResponse.findMany.mockRejectedValueOnce(failure);

    await expect(detail()).rejects.toBe(failure);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("no devuelve éxito cuando falla la finalización de la transacción", async () => {
    configure(fixture());

    const failure = new Error("SIMULATED_TRANSACTION_COMPLETION_FAILURE");

    mocks.transaction.mockImplementationOnce(
      async (work: (tx: typeof mocks.tx) => Promise<unknown>) => {
        await work(mocks.tx);

        throw failure;
      },
    );

    await expect(detail()).rejects.toBe(failure);
  });
});

//
// ======================================================
// D2.4.8.A - FIXTURES DEL REPOSITORIO POST
// ======================================================

const START_IDS = {
  level: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  unit: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
};

function configureStartScope(f: Fixture, missingAt: number | null = null) {
  const rows = [
    // 1. Usuario autorizado.
    [{ id: IDS.actor }],

    // 2. Evaluación.
    [
      {
        ...f.row.assessment,
        levelId: START_IDS.level,
        unitId: START_IDS.unit,
      },
    ],

    // 3. Inscripción.
    [
      {
        id: IDS.enrollment,
        courseId: IDS.course,
        userId: IDS.actor,
      },
    ],

    // 4. Curso.
    [{ id: IDS.course }],

    // 5. Nivel.
    [{ id: START_IDS.level }],

    // 6. Unidad.
    [{ id: START_IDS.unit }],
  ];

  rows.forEach((result, index) => {
    mocks.tx.$queryRaw.mockResolvedValueOnce(index === missingAt ? [] : result);
  });
}

function configureStartVersion(f: Fixture) {
  mocks.tx.assessmentVersion.findFirst.mockResolvedValue(f.row.version);

  mocks.tx.assessmentOption.findMany.mockResolvedValue(f.options);
}

function configureNewStart(f: Fixture, consumed = 0) {
  configureStartScope(f);
  configureStartVersion(f);

  // No existe asociación para el requestId.
  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

  // No existe OPEN persistido.
  mocks.tx.$queryRaw.mockResolvedValueOnce([]);

  // Reloj posterior a los bloqueos.
  mocks.tx.$queryRaw.mockResolvedValueOnce([{ now: f.now }]);

  // Contenido de la publicación.
  mocks.tx.$queryRaw.mockResolvedValueOnce(f.questions);

  mocks.tx.assessmentAttempt.count.mockResolvedValue(consumed);

  // Fechas sintéticas devueltas por PostgreSQL.
  const insertedAt = new Date(f.now.getTime() + 1);

  const postInsertNow = new Date(f.now.getTime() + 2);

  mocks.tx.assessmentAttempt.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...data,

      startedAt: insertedAt,

      expiresAt: f.row.version.closesAt,
    }),
  );

  // Reloj posterior al INSERT.
  mocks.tx.$queryRaw.mockResolvedValueOnce([{ now: postInsertNow }]);
}

function configureReplayStart(f: Fixture) {
  configureStartScope(f);
  configureStartVersion(f);

  // Búsqueda por requestId.
  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(f.row);

  // Bloquear el intento original.
  mocks.tx.$queryRaw.mockResolvedValueOnce([{ id: f.row.id }]);

  // Releer después del bloqueo.
  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(f.row);

  // Reloj SQL.
  mocks.tx.$queryRaw.mockResolvedValueOnce([{ now: f.now }]);

  // Solo se utilizará si el intento está vigente.
  mocks.tx.$queryRaw.mockResolvedValueOnce(f.questions);
}

function configureExistingOpen(f: Fixture) {
  configureStartScope(f);
  configureStartVersion(f);

  // La clave solicitada es diferente.
  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

  // Existe un OPEN propio.
  mocks.tx.$queryRaw.mockResolvedValueOnce([{ id: f.row.id }]);

  // Relectura del OPEN bloqueado.
  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(f.row);

  mocks.tx.$queryRaw.mockResolvedValueOnce([{ now: f.now }]);
}

function startAttempt(requestId = IDS.request) {
  return assessmentAttemptRepository.start(
    IDS.assessment,
    IDS.actor,
    requestId,
  );
}

function expectNoStartWrites() {
  expect(mocks.tx.assessmentAttempt.create).not.toHaveBeenCalled();

  expect(mocks.tx.assessmentAttempt.updateMany).not.toHaveBeenCalled();

  expect(mocks.tx.$executeRaw).not.toHaveBeenCalled();
}

//
// ======================================================
// D2.4.8.A - AUTORIZACIÓN Y ORDEN DE BLOQUEOS
// ======================================================

describe("D2.4 - Autorización y bloqueos POST", () => {
  it("utiliza una única transacción ReadCommitted", async () => {
    configureNewStart(fixture());

    await startAttempt();

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "ReadCommitted",
    });

    expect(mocks.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it("adquiere los seis bloqueos académicos en el orden normativo", async () => {
    configureNewStart(fixture());

    await startAttempt();

    const expected = [
      ["public.users", "FOR SHARE"],

      ["public.assessments", "FOR UPDATE"],

      ["public.enrollments", "FOR NO KEY UPDATE"],

      ["public.courses", "FOR SHARE"],

      ["public.course_levels", "FOR SHARE"],

      ["public.course_units", "FOR SHARE"],
    ];

    expected.forEach(([table, lock], index) => {
      const sql = sqlText(mocks.tx.$queryRaw.mock.calls[index]![0]);

      expect(sql).toContain(`FROM ${table}`);

      expect(sql.endsWith(lock!)).toBe(true);
    });
  });

  it("revalida el rol y estado del usuario dentro de la transacción", async () => {
    configureNewStart(fixture());

    await startAttempt();

    const call = mocks.tx.$queryRaw.mock.calls[0]!;

    const sql = sqlText(call[0]);

    expect(sql).toContain("role = 'USER'");

    expect(sql).toContain("status = 'ACTIVE'");

    expect(call[1]).toBe(IDS.actor);

    expect(sql).toContain("FOR SHARE");
  });

  it("rechaza una cuenta no autorizada antes de consultar la evaluación", async () => {
    configureStartScope(fixture(), 0);

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 403,

      code: "INSUFFICIENT_PERMISSIONS",
    });

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it.each([
    {
      resource: "evaluación",
      index: 1,
    },
    {
      resource: "inscripción",
      index: 2,
    },
    {
      resource: "curso",
      index: 3,
    },
    {
      resource: "nivel",
      index: 4,
    },
    {
      resource: "unidad",
      index: 5,
    },
  ])(
    "rechaza un recurso académico inaccesible: $resource",
    async ({ index }) => {
      configureStartScope(fixture(), index);

      await expect(startAttempt()).resolves.toEqual({
        kind: "REJECT",

        code: "ASSESSMENT_NOT_FOUND",
      });

      expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(index + 1);

      expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();

      expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();

      expectNoStartWrites();
    },
  );

  it("rechaza una evaluación DRAFT antes de consultar la inscripción", async () => {
    const f = fixture();

    f.row.assessment.status = "DRAFT";

    configureStartScope(f);

    await expect(startAttempt()).resolves.toEqual({
      kind: "REJECT",

      code: "ASSESSMENT_NOT_FOUND",
    });

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(2);

    expectNoStartWrites();
  });

  it.each([
    {
      scope: "COURSE",
      retention: "HIGHEST",
    },
    {
      scope: "UNIT",
      retention: "LATEST",
    },
  ])(
    "rechaza una evaluación fuera del piloto: $scope/$retention",
    async ({ scope, retention }) => {
      const f = fixture();

      f.row.assessment.scope = scope;

      f.row.assessment.retention = retention;

      configureStartScope(f);

      await expect(startAttempt()).resolves.toEqual({
        kind: "REJECT",

        code: "ASSESSMENT_NOT_FOUND",
      });

      expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(2);

      expectNoStartWrites();
    },
  );

  it("comprueba la propiedad de inscripción y las relaciones de la jerarquía", async () => {
    configureNewStart(fixture());

    await startAttempt();

    const enrollment = mocks.tx.$queryRaw.mock.calls[2]!;

    expect(sqlText(enrollment[0])).toContain("user_id = ?::uuid");

    expect(sqlText(enrollment[0])).toContain("course_id = ?::uuid");

    expect(enrollment.slice(1)).toEqual([IDS.actor, IDS.course]);

    const course = mocks.tx.$queryRaw.mock.calls[3]!;

    const level = mocks.tx.$queryRaw.mock.calls[4]!;

    const unit = mocks.tx.$queryRaw.mock.calls[5]!;

    for (const call of [course, level, unit]) {
      const sql = sqlText(call[0]);

      expect(sql).toContain("status = 'PUBLISHED'");

      expect(sql).toContain("deleted_at IS NULL");
    }

    expect(level.slice(1)).toEqual([START_IDS.level, IDS.course]);

    expect(unit.slice(1)).toEqual([START_IDS.unit, START_IDS.level]);
  });
});

//
// ======================================================
// D2.4.8.A - CREACIÓN E IDEMPOTENCIA
// ======================================================

describe("D2.4 - Creación e idempotencia POST", () => {
  it("crea un intento nuevo con identidad y fechas devueltas por SQL", async () => {
    const f = fixture();

    configureNewStart(f);

    const result = await startAttempt();

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",

        attempt: {
          assessmentId: IDS.assessment,
          versionId: IDS.version,
          number: 1,
          revision: 1,
          state: "OPEN",
          effectiveState: "OPEN",
          contentStatus: "RESOLVABLE",
          canResume: true,

          startedAt: "2026-11-30T16:00:00.001Z",

          expiresAt: "2026-11-30T17:00:00.000Z",
        },

        serverNow: "2026-11-30T16:00:00.002Z",
      },
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.updateMany).not.toHaveBeenCalled();

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();

    const createArgs = mocks.tx.assessmentAttempt.create.mock.calls[0]![0];

    expect(createArgs.data).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),

      assessmentId: IDS.assessment,
      courseId: IDS.course,
      enrollmentId: IDS.enrollment,
      versionId: IDS.version,
      requestId: IDS.request,
      number: 1,
      revision: 1,
      state: "OPEN",
    });

    if (result.kind !== "SUCCESS") {
      throw new Error("Se esperaba un inicio confirmado.");
    }

    expect(result.data.attempt.id).toBe(createArgs.data.id);

    expect(result.data).not.toHaveProperty("questions");

    expect(result.data).not.toHaveProperty("responses");
  });

  it("cuenta todas las oportunidades históricas sin filtrar estado ni versión", async () => {
    configureNewStart(fixture(), 1);

    const result = await startAttempt();

    expect(mocks.tx.assessmentAttempt.count).toHaveBeenCalledWith({
      where: {
        enrollmentId: IDS.enrollment,
        assessmentId: IDS.assessment,
      },
    });

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",

        attempt: {
          number: 2,
        },
      },
    });
  });

  it("consulta el reloj después del bloqueo OPEN y nuevamente después del INSERT", async () => {
    configureNewStart(fixture());

    await startAttempt();

    const query = mocks.tx.$queryRaw;

    const openSql = sqlText(query.mock.calls[6]![0]);

    expect(openSql).toContain("state = 'OPEN'");

    expect(openSql).toContain("LIMIT 2");

    expect(openSql).toContain("FOR UPDATE");

    expect(sqlText(query.mock.calls[7]![0])).toContain("clock_timestamp()");

    expect(sqlText(query.mock.calls[9]![0])).toContain("clock_timestamp()");

    expect(query.mock.invocationCallOrder[6]!).toBeLessThan(
      query.mock.invocationCallOrder[7]!,
    );

    expect(
      mocks.tx.assessmentAttempt.create.mock.invocationCallOrder[0]!,
    ).toBeLessThan(query.mock.invocationCallOrder[9]!);
  });

  it("busca requestId exclusivamente dentro de la inscripción", async () => {
    configureNewStart(fixture());

    await startAttempt();

    expect(mocks.tx.assessmentAttempt.findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        enrollmentId: IDS.enrollment,
        requestId: IDS.request,
      },

      select: {
        id: true,
        assessmentId: true,
        enrollmentId: true,
        courseId: true,
        requestId: true,
      },
    });
  });

  it("recupera el intento original sin crear ni consumir otra oportunidad", async () => {
    configureReplayStart(fixture());

    const result = await startAttempt();

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "REPLAYED",

        attempt: {
          id: IDS.attempt,
          versionId: IDS.version,
          number: 1,
          revision: 1,
          state: "OPEN",
          canResume: true,
        },
      },
    });

    expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();

    expectNoStartWrites();

    const locked = sqlText(mocks.tx.$queryRaw.mock.calls[6]![0]);

    expect(locked).toContain("FROM public.assessment_attempts");

    expect(locked).toContain("request_id = ?::uuid");

    expect(locked).toContain("FOR UPDATE");
  });

  it("recupera la versión histórica aunque el padre tenga otra publicación", async () => {
    const f = fixture();

    f.row.assessment.publishedVersionId = IDS.other;

    configureReplayStart(f);

    const result = await startAttempt();

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "REPLAYED",

        version: {
          id: IDS.version,
        },
      },
    });

    expect(mocks.tx.assessmentVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: IDS.version,
          assessmentId: IDS.assessment,

          sealedAt: {
            not: null,
          },
        },
      }),
    );

    expectNoStartWrites();
  });

  it("permite replay de una evaluación archivada", async () => {
    const f = fixture();

    f.row.assessment.status = "ARCHIVED";

    configureReplayStart(f);

    await expect(startAttempt()).resolves.toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "REPLAYED",
      },
    });

    expectNoStartWrites();
  });

  it("rechaza una colisión de requestId sin bloquear otra evaluación", async () => {
    const f = fixture();

    configureStartScope(f);

    mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce({
      ...f.row,
      assessmentId: IDS.other,
    });

    const result = await startAttempt();

    expect(result).toEqual({
      kind: "REJECT",

      code: "ATTEMPT_REQUEST_CONFLICT",
    });

    // Solo los seis bloqueos académicos.
    // Ningún bloqueo de otro intento.

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(6);

    expect(mocks.tx.assessmentVersion.findFirst).not.toHaveBeenCalled();

    expect(JSON.stringify(result)).not.toContain(IDS.other);

    expectNoStartWrites();
  });

  it.each(["PUBLISHED", "ARCHIVED"])(
    "rechaza otra clave cuando existe un OPEN vigente: %s",
    async (status) => {
      const f = fixture();

      f.row.assessment.status = status;

      configureExistingOpen(f);

      await expect(startAttempt(IDS.other)).resolves.toEqual({
        kind: "REJECT",

        code: "ATTEMPT_ALREADY_OPEN",

        attemptId: IDS.attempt,
      });

      expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();

      expect(mocks.tx.assessmentOption.findMany).not.toHaveBeenCalled();

      expectNoStartWrites();
    },
  );

  it("rechaza múltiples intentos OPEN sin seleccionar uno arbitrariamente", async () => {
    const f = fixture();

    configureStartScope(f);

    mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

    mocks.tx.$queryRaw.mockResolvedValueOnce([
      { id: IDS.attempt },
      { id: IDS.other },
    ]);

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
    });

    expectNoStartWrites();
  });

  it("no expone identificadores privados al iniciar un intento", async () => {
    configureNewStart(fixture());

    const result = await startAttempt();

    const serialized = JSON.stringify(result);

    for (const value of [
      IDS.request,
      IDS.enrollment,
      IDS.course,
      IDS.actor,
      IDS.optionA,
      IDS.optionB,
      IDS.optionC,
    ]) {
      expect(serialized).not.toContain(value);
    }

    for (const field of [
      "rubric",
      "feedback",
      "weight",
      "optionId",
      "requestId",
      "enrollmentId",
      "payload",
      "questions",
      "responses",
      "algorithm",
    ]) {
      expect(serialized).not.toContain(`"${field}"`);
    }
  });
});

//
// ======================================================
// D2.4.8.B - FIXTURES DE VENCIMIENTO Y TRANSACCIONES
// ======================================================

const EXPIRATION_IDS = {
  version: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};

function configureExpiredStart(
  f: Fixture,
  {
    newPublication = true,
    consumed = 1,
    overrides = {},
  }: {
    newPublication?: boolean;
    consumed?: number;
    overrides?: Partial<Fixture["row"]["version"]>;
  } = {},
) {
  // El intento histórico venció a las 17:00.
  f.now = new Date("2026-11-30T18:00:00.000Z");

  const published = newPublication
    ? {
        ...f.row.version,

        id: EXPIRATION_IDS.version,

        number: 2,

        sealedAt: new Date("2026-11-30T17:15:00.000Z"),

        opensAt: new Date("2026-11-30T17:30:00.000Z"),

        closesAt: new Date("2026-11-30T19:00:00.000Z"),

        ...overrides,
      }
    : {
        ...f.row.version,
        ...overrides,
      };

  f.row.assessment.publishedVersionId = published.id;

  configureExistingOpen(f);

  // Primero se recupera la versión histórica.
  // Después se recupera la publicación actual.

  mocks.tx.assessmentVersion.findFirst
    .mockResolvedValueOnce(f.row.version)
    .mockResolvedValueOnce(published);

  mocks.tx.$queryRaw.mockResolvedValueOnce(
    f.questions.map((question) => ({
      ...question,
      versionId: published.id,
    })),
  );

  mocks.tx.assessmentAttempt.count.mockResolvedValue(consumed);

  mocks.tx.assessmentAttempt.updateMany.mockResolvedValue({
    count: 1,
  });

  mocks.tx.assessmentAttempt.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...data,

      startedAt: new Date(f.now.getTime() + 1),

      expiresAt: published.closesAt,
    }),
  );

  mocks.tx.$queryRaw.mockResolvedValueOnce([
    {
      now: new Date(f.now.getTime() + 2),
    },
  ]);

  return published;
}

// Registra cómo termina el callback transaccional.
//
// No demuestra un COMMIT o ROLLBACK real de PostgreSQL.
// Permite comprobar si el repositorio retorna
// normalmente o propaga una excepción.

function observeStartTransaction() {
  const events: string[] = [];

  mocks.transaction.mockImplementationOnce(
    async (work: (tx: typeof mocks.tx) => Promise<unknown>) => {
      events.push("BEGIN");

      try {
        const result = await work(mocks.tx);

        events.push("CALLBACK_RESOLVED");

        return result;
      } catch (error) {
        events.push("CALLBACK_REJECTED");

        throw error;
      }
    },
  );

  return events;
}

function expectNoAttemptCreation() {
  expect(mocks.tx.assessmentAttempt.create).not.toHaveBeenCalled();
}

//
// ======================================================
// D2.4.8.B - VENTANAS Y RESTRICCIONES ACADÉMICAS
// ======================================================

describe("D2.4 - Ventanas y restricciones POST", () => {
  it.each([
    {
      scenario: "apertura futura",
      now: "2026-11-30T14:59:59.999Z",
      consumed: 0,
      code: "ASSESSMENT_NOT_YET_OPEN",
    },
    {
      scenario: "cierre exacto",
      now: "2026-11-30T17:00:00.000Z",
      consumed: 0,
      code: "ASSESSMENT_CLOSED",
    },
    {
      scenario: "después del cierre",
      now: "2026-11-30T18:00:00.000Z",
      consumed: 0,
      code: "ASSESSMENT_CLOSED",
    },
    {
      scenario: "cupo agotado",
      now: "2026-11-30T16:00:00.000Z",
      consumed: 2,
      code: "ASSESSMENT_ATTEMPTS_EXHAUSTED",
    },
  ])("rechaza sin escrituras: $scenario", async ({ now, consumed, code }) => {
    const f = fixture();

    f.now = new Date(now);

    configureNewStart(f, consumed);

    await expect(startAttempt()).resolves.toEqual({
      kind: "REJECT",
      code,
    });

    expectNoStartWrites();
  });

  it("permite iniciar exactamente en la fecha de apertura", async () => {
    const f = fixture();

    f.now = new Date("2026-11-30T15:00:00.000Z");

    configureNewStart(f);

    await expect(startAttempt()).resolves.toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",
      },
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);
  });

  it("rechaza una publicación incompatible sin consumir oportunidades", async () => {
    const f = fixture();

    f.row.version.algorithm = "official-v2";

    configureNewStart(f);

    await expect(startAttempt()).resolves.toEqual({
      kind: "REJECT",

      code: "ASSESSMENT_CONTENT_UNSUPPORTED",
    });

    expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it("una evaluación archivada sin OPEN no permite iniciar", async () => {
    const f = fixture();

    f.row.assessment.status = "ARCHIVED";

    configureNewStart(f);

    await expect(startAttempt()).resolves.toEqual({
      kind: "REJECT",

      code: "ASSESSMENT_NOT_FOUND",
    });

    expect(mocks.tx.assessmentVersion.findFirst).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it("conserva CREATED si vence después del INSERT válido", async () => {
    const f = fixture();

    f.now = new Date("2026-11-30T16:59:59.998Z");

    configureNewStart(f);

    const result = await startAttempt();

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",

        attempt: {
          state: "OPEN",

          effectiveState: "EXPIRED",

          contentStatus: "CLOSED",

          canResume: false,

          startedAt: "2026-11-30T16:59:59.999Z",
        },

        serverNow: "2026-11-30T17:00:00.000Z",
      },
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.assessmentAttempt.updateMany).not.toHaveBeenCalled();
  });
});

// ======================================================
// D2.4.8.B - MATERIALIZACIÓN DE VENCIMIENTOS
// ======================================================

describe("D2.4 - Materialización EXPIRED POST", () => {
  it("materializa el OPEN vencido antes de crear el segundo intento", async () => {
    const f = fixture();

    const published = configureExpiredStart(f);
    const events = observeStartTransaction();
    const result = await startAttempt(IDS.other);

    expect(result).toMatchObject({
      kind: "SUCCESS",
      data: {
        outcome: "CREATED",
        attempt: {
          versionId: published.id,
          number: 2,
          revision: 1,
          state: "OPEN",
        },
      },
    });

    expect(mocks.tx.assessmentAttempt.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.tx.assessmentAttempt.updateMany).toHaveBeenCalledWith({
      where: {
        id: IDS.attempt,
        assessmentId: IDS.assessment,
        enrollmentId: IDS.enrollment,
        courseId: IDS.course,
        state: "OPEN",
        revision: 1,
        expiresAt: {
          lte: f.now,
        },
      },
      data: {
        state: "EXPIRED",
        revision: {
          increment: 1,
        },
      },
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);
    expect(
      mocks.tx.assessmentAttempt.updateMany.mock.invocationCallOrder[0]!,
    ).toBeLessThan(
      mocks.tx.assessmentAttempt.create.mock.invocationCallOrder[0]!,
    );

    expect(events).toEqual(["BEGIN", "CALLBACK_RESOLVED"]);
  });

  it("materializa EXPIRED cuando la evaluación está cerrada", async () => {
    const f = fixture();

    configureExpiredStart(f, {
      newPublication: false,
    });

    const events = observeStartTransaction();

    await expect(startAttempt(IDS.other)).resolves.toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_CLOSED",
    });

    expect(mocks.tx.assessmentAttempt.updateMany).toHaveBeenCalledTimes(1);
    expectNoAttemptCreation();
    expect(events).toEqual(["BEGIN", "CALLBACK_RESOLVED"]);
  });

  it("materializa EXPIRED cuando el cupo histórico está agotado", async () => {
    const f = fixture();

    configureExpiredStart(f, {
      consumed: 2,
    });

    const events = observeStartTransaction();

    await expect(startAttempt(IDS.other)).resolves.toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_ATTEMPTS_EXHAUSTED",
    });

    expect(mocks.tx.assessmentAttempt.updateMany).toHaveBeenCalledTimes(1);
    expectNoAttemptCreation();
    expect(events).toEqual(["BEGIN", "CALLBACK_RESOLVED"]);
  });

  it("no materializa vencimientos si la nueva publicación todavía no abre", async () => {
    configureExpiredStart(fixture(), {
      overrides: {
        opensAt: new Date("2026-11-30T18:30:00.000Z"),
      },
    });

    await expect(startAttempt(IDS.other)).resolves.toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_NOT_YET_OPEN",
    });

    expectNoStartWrites();
  });

  it("no materializa vencimientos si la publicación es incompatible", async () => {
    configureExpiredStart(fixture(), {
      overrides: {
        algorithm: "official-v2",
      },
    });

    await expect(startAttempt(IDS.other)).resolves.toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_CONTENT_UNSUPPORTED",
    });

    expectNoStartWrites();
  });

  it("no materializa vencimientos de una evaluación archivada", async () => {
    const f = fixture();

    f.row.assessment.status = "ARCHIVED";
    f.now = new Date("2026-11-30T18:00:00.000Z");

    configureExistingOpen(f);

    await expect(startAttempt(IDS.other)).resolves.toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_NOT_FOUND",
    });

    expectNoStartWrites();
  });

  it("replay de un OPEN vencido no materializa EXPIRED", async () => {
    const f = fixture();

    f.now = new Date("2026-11-30T18:00:00.000Z");

    configureReplayStart(f);

    await expect(startAttempt()).resolves.toMatchObject({
      kind: "SUCCESS",
      data: {
        outcome: "REPLAYED",
        attempt: {
          id: IDS.attempt,
          state: "OPEN",
          effectiveState: "EXPIRED",
          contentStatus: "CLOSED",
          revision: 1,
          canResume: false,
        },
      },
    });

    expect(mocks.tx.assessmentOption.findMany).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it.each(["SUBMITTED", "EXPIRED"])(
    "replay de un intento terminal %s no realiza escrituras",
    async (state) => {
      const f = fixture();

      f.row.state = state;
      f.row.revision = 2;
      f.now = new Date("2026-11-30T18:00:00.000Z");

      configureReplayStart(f);

      await expect(startAttempt()).resolves.toMatchObject({
        kind: "SUCCESS",
        data: {
          outcome: "REPLAYED",
          attempt: {
            state,
            effectiveState: state,
            contentStatus: "CLOSED",
            canResume: false,
          },
        },
      });

      expect(mocks.tx.assessmentOption.findMany).not.toHaveBeenCalled();
      expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();
      expectNoStartWrites();
    },
  );
});

// ======================================================
// D2.4.8.B - ATOMICIDAD Y FINALIZACIÓN TRANSACCIONAL
// ======================================================

describe("D2.4 - Atomicidad y rollback POST", () => {
  it.each([0, 2])(
    "aborta si la materialización modifica %s filas",
    async (count) => {
      configureExpiredStart(fixture());

      mocks.tx.assessmentAttempt.updateMany.mockResolvedValueOnce({
        count,
      });

      const events = observeStartTransaction();

      await expect(startAttempt(IDS.other)).rejects.toMatchObject({
        statusCode: 500,

        code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
      });

      expectNoAttemptCreation();

      expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);
    },
  );

  it("aborta si falla técnicamente el UPDATE", async () => {
    configureExpiredStart(fixture());

    mocks.tx.assessmentAttempt.updateMany.mockRejectedValueOnce(
      new Error("PRIVATE_SIMULATED_UPDATE_FAILURE"),
    );

    const events = observeStartTransaction();

    await expect(startAttempt(IDS.other)).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_START_FAILED",
    });

    expectNoAttemptCreation();

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);
  });

  it("propaga el fallo del INSERT después de materializar EXPIRED", async () => {
    configureExpiredStart(fixture());

    mocks.tx.assessmentAttempt.create.mockRejectedValueOnce(
      new Error("PRIVATE_SIMULATED_INSERT_FAILURE"),
    );

    const events = observeStartTransaction();

    await expect(startAttempt(IDS.other)).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_START_FAILED",

      message: "No fue posible completar el inicio del intento.",
    });

    expect(mocks.tx.assessmentAttempt.updateMany).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(
      mocks.tx.assessmentAttempt.updateMany.mock.invocationCallOrder[0]!,
    ).toBeLessThan(
      mocks.tx.assessmentAttempt.create.mock.invocationCallOrder[0]!,
    );

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("aborta si el INSERT devuelve una identidad inconsistente", async () => {
    const f = fixture();

    configureNewStart(f);

    mocks.tx.assessmentAttempt.create.mockResolvedValueOnce({
      ...f.row,
      enrollmentId: IDS.other,
    });

    const events = observeStartTransaction();

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
    });

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);
  });

  it("no confirma CREATED si falla el reloj posterior al INSERT", async () => {
    const f = fixture();

    configureStartScope(f);

    configureStartVersion(f);

    mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

    mocks.tx.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ now: f.now }])
      .mockResolvedValueOnce(f.questions)
      .mockRejectedValueOnce(new Error("PRIVATE_POST_INSERT_CLOCK_FAILURE"));

    mocks.tx.assessmentAttempt.count.mockResolvedValue(0);

    mocks.tx.assessmentAttempt.create.mockResolvedValueOnce(f.row);

    const events = observeStartTransaction();

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_START_FAILED",
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);
  });

  it("no devuelve éxito si falla la confirmación de la transacción", async () => {
    configureNewStart(fixture());

    let callbackResult: unknown;

    mocks.transaction.mockImplementationOnce(
      async (work: (tx: typeof mocks.tx) => Promise<unknown>) => {
        callbackResult = await work(mocks.tx);

        throw new Error("PRIVATE_SIMULATED_COMMIT_FAILURE");
      },
    );

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 500,

      code: "ASSESSMENT_ATTEMPT_START_FAILED",
    });

    expect(callbackResult).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",
      },
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);
  });
});

//
// ======================================================
// D2.4.8.C - FIXTURES DE ERRORES Y RECUPERACIÓN
// ======================================================

const UNIQUE_REQUEST_CONSTRAINT =
  "assessment_attempts_enrollment_id_request_id_key";

const UNIQUE_NUMBER_CONSTRAINT =
  "assessment_attempts_enrollment_id_assessment_id_number_key";

function uniqueRequestFailure() {
  return {
    code: "P2002",

    meta: {
      modelName: "AssessmentAttempt",

      target: UNIQUE_REQUEST_CONSTRAINT,
    },

    message: "PRIVATE_SIMULATED_UNIQUE_FAILURE",
  };
}

function configureConflictReplay(f: Fixture) {
  // Primera búsqueda de la recuperación limitada.

  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(f.row);

  // Autorización renovada, búsqueda idempotente,
  // bloqueo y relectura del intento original.

  configureReplayStart(f);
}

function configureFailedInsert(f: Fixture, error: unknown) {
  configureStartScope(f);
  configureStartVersion(f);

  mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

  mocks.tx.$queryRaw
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ now: f.now }])
    .mockResolvedValueOnce(f.questions);

  mocks.tx.assessmentAttempt.count.mockResolvedValue(0);

  mocks.tx.assessmentAttempt.create.mockRejectedValueOnce(error);

  // No preparar el reloj posterior al INSERT:
  // la operación fallará antes de llegar a él.
}

function expectTemporaryFailure() {
  return expect.objectContaining({
    statusCode: 503,

    code: "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
  });
}

function expectUnexpectedStartFailure() {
  return expect.objectContaining({
    statusCode: 500,

    code: "ASSESSMENT_ATTEMPT_START_FAILED",

    message: "No fue posible completar el inicio del intento.",

    details: undefined,
  });
}

//
// ======================================================
// D2.4.8.C - CLASIFICACIÓN DE UNICIDAD
// ======================================================

describe("D2.4 - Clasificación de unicidad POST", () => {
  it.each([
    {
      scenario: "P2002 por índice requestId",

      error: uniqueRequestFailure(),
    },
    {
      scenario: "P2002 por índice number",

      error: {
        code: "P2002",
        meta: {
          target: UNIQUE_NUMBER_CONSTRAINT,
        },
      },
    },
    {
      scenario: "P2002 por índice OPEN",

      error: {
        code: "P2002",
        meta: {
          target: "official_one_open",
        },
      },
    },
    {
      scenario: "P2002 por campos Prisma",

      error: {
        code: "P2002",
        meta: {
          modelName: "AssessmentAttempt",
          target: ["enrollmentId", "requestId"],
        },
      },
    },
    {
      scenario: "P2002 por columnas SQL",

      error: {
        code: "P2002",
        meta: {
          target: ["enrollment_id", "assessment_id", "number"],
        },
      },
    },
    {
      scenario: "P2002 por campos OPEN",

      error: {
        code: "P2002",
        meta: {
          target: ["enrollmentId", "assessmentId"],
        },
      },
    },
    {
      scenario: "SQLSTATE 23505 directo",

      error: {
        code: "23505",
        constraint: UNIQUE_REQUEST_CONSTRAINT,
      },
    },
    {
      scenario: "SQLSTATE 23505 envuelto por Prisma",

      error: {
        code: "P2010",
        meta: {
          code: "23505",
          constraint: "official_one_open",
        },
      },
    },
  ])(
    "reconoce unicidad sin inventar un replay: $scenario",
    async ({ error }) => {
      // La primera transacción termina con error.

      mocks.transaction.mockRejectedValueOnce(error);

      // La segunda transacción revalida el acceso.

      configureStartScope(fixture());

      // No existe intento para la clave original.

      mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

      await expect(startAttempt()).rejects.toMatchObject({
        statusCode: 409,

        code: "ATTEMPT_START_CONFLICT",
      });

      expect(mocks.transaction).toHaveBeenCalledTimes(2);

      expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(6);

      expect(mocks.tx.assessmentAttempt.count).not.toHaveBeenCalled();

      expectNoStartWrites();
    },
  );

  it.each([
    {
      scenario: "clave primaria inesperada",

      error: {
        code: "P2002",
        meta: {
          modelName: "AssessmentAttempt",
          target: ["id"],
        },
      },
    },
    {
      scenario: "índice desconocido",

      error: {
        code: "P2002",
        meta: {
          target: "unknown_unique_constraint",
        },
      },
    },
    {
      scenario: "modelo diferente",

      error: {
        code: "P2002",
        meta: {
          modelName: "User",
          target: ["enrollmentId", "requestId"],
        },
      },
    },
    {
      scenario: "metadatos ausentes",

      error: {
        code: "P2002",
      },
    },
    {
      scenario: "SQLSTATE 23505 no reconocido",

      error: {
        code: "23505",
        constraint: "assessment_attempts_pkey",
      },
    },
    {
      scenario: "SQLSTATE 23514 directo",

      error: {
        code: "23514",
        message: "Cupo agotado",
      },
    },
    {
      scenario: "SQLSTATE 23514 envuelto",

      error: {
        code: "P2010",
        meta: {
          code: "23514",
          message: "Fuera de plazo",
        },
      },
    },
    {
      scenario: "mensaje libre que imita unicidad",

      error: new Error("P2002 " + UNIQUE_REQUEST_CONSTRAINT),
    },
  ])("sanitiza un error no reconocido: $scenario", async ({ error }) => {
    mocks.transaction.mockRejectedValueOnce(error);

    await expect(startAttempt()).rejects.toMatchObject(
      expectUnexpectedStartFailure(),
    );

    // No realizar recuperación ni reintentar
    // la escritura ante errores desconocidos.

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.tx.$queryRaw).not.toHaveBeenCalled();

    expectNoStartWrites();
  });
});

//
// ======================================================
// D2.4.8.C - INDISPONIBILIDAD TRANSACCIONAL
// ======================================================

describe("D2.4 - Indisponibilidad y errores POST", () => {
  it.each(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034"])(
    "clasifica el error Prisma %s como temporal",
    async (code) => {
      mocks.transaction.mockRejectedValueOnce({
        code,

        message: "PRIVATE_PRISMA_FAILURE",
      });

      await expect(startAttempt()).rejects.toMatchObject(
        expectTemporaryFailure(),
      );

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expectNoStartWrites();
    },
  );

  it.each(["08001", "08003", "08006", "40001", "40P01", "55P03", "57P01"])(
    "clasifica SQLSTATE %s como temporal",
    async (code) => {
      mocks.transaction.mockRejectedValueOnce({
        code,

        message: "PRIVATE_SQL_FAILURE",
      });

      await expect(startAttempt()).rejects.toMatchObject(
        expectTemporaryFailure(),
      );

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expectNoStartWrites();
    },
  );

  it.each(["40P01", "40001"])(
    "reconoce SQLSTATE %s envuelto por Prisma",
    async (code) => {
      mocks.transaction.mockRejectedValueOnce({
        code: "P2010",

        meta: {
          code,

          message: "PRIVATE_SQL_FAILURE",
        },
      });

      await expect(startAttempt()).rejects.toMatchObject(
        expectTemporaryFailure(),
      );

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expectNoStartWrites();
    },
  );

  it("no reintenta automáticamente un INSERT ante deadlock", async () => {
    configureFailedInsert(fixture(), {
      code: "P2034",

      message: "PRIVATE_DEADLOCK_FAILURE",
    });

    const events = observeStartTransaction();

    await expect(startAttempt()).rejects.toMatchObject(
      expectTemporaryFailure(),
    );

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("comunica 503 cuando se pierde la conexión durante el commit", async () => {
    configureNewStart(fixture());

    let callbackResult: unknown;

    mocks.transaction.mockImplementationOnce(
      async (work: (tx: typeof mocks.tx) => Promise<unknown>) => {
        callbackResult = await work(mocks.tx);

        throw {
          code: "P1017",

          message: "PRIVATE_CONNECTION_LOST_DURING_COMMIT",
        };
      },
    );

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 503,

      code: "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",

      message: expect.stringContaining("misma clave"),

      details: undefined,
    });

    // El callback terminó correctamente,
    // pero el resultado del COMMIT es incierto.

    expect(callbackResult).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "CREATED",
      },
    });

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("no expone mensajes SQL ni credenciales del error original", async () => {
    const privateMessage =
      "postgresql://PRIVATE_USER:PRIVATE_PASSWORD@localhost/db";

    mocks.transaction.mockRejectedValueOnce(new Error(privateMessage));

    await expect(startAttempt()).rejects.toMatchObject(
      expectUnexpectedStartFailure(),
    );

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expectNoStartWrites();
  });
});

//
// ======================================================
// D2.4.8.C - RECUPERACIÓN SEGURA DE CONFLICTOS
// ======================================================

describe("D2.4 - Recuperación de conflictos POST", () => {
  it("recupera el intento original después de un conflicto en el INSERT", async () => {
    const f = fixture();

    configureFailedInsert(f, uniqueRequestFailure());

    const events = observeStartTransaction();

    configureConflictReplay(f);

    const result = await startAttempt();

    expect(result).toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "REPLAYED",

        attempt: {
          id: IDS.attempt,
          number: 1,
          versionId: IDS.version,
        },
      },
    });

    expect(events).toEqual(["BEGIN", "CALLBACK_REJECTED"]);

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expect(mocks.transaction).toHaveBeenNthCalledWith(2, expect.any(Function), {
      isolationLevel: "ReadCommitted",
    });

    // El único INSERT pertenece a la transacción
    // original que falló.

    expect(mocks.tx.assessmentAttempt.create).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.updateMany).not.toHaveBeenCalled();

    expect(mocks.tx.assessmentAttempt.count).toHaveBeenCalledTimes(1);

    // El intento de recuperación no escribe.

    expect(mocks.tx.$executeRaw).not.toHaveBeenCalled();

    expect(mocks.transaction.mock.invocationCallOrder[1]!).toBeGreaterThan(
      mocks.tx.assessmentAttempt.create.mock.invocationCallOrder[0]!,
    );

    // La recuperación vuelve a consultar al usuario.

    const actorQueries = mocks.tx.$queryRaw.mock.calls.filter((call) =>
      sqlText(call[0]).includes("FROM public.users"),
    );

    expect(actorQueries).toHaveLength(2);
  });

  it("recupera únicamente metadatos de un intento incompatible", async () => {
    const f = fixture();

    f.row.version.algorithm = "official-v2";

    mocks.transaction.mockRejectedValueOnce(uniqueRequestFailure());

    configureConflictReplay(f);

    await expect(startAttempt()).resolves.toMatchObject({
      kind: "SUCCESS",

      data: {
        outcome: "REPLAYED",

        attempt: {
          id: IDS.attempt,
          state: "OPEN",
          effectiveState: "OPEN",
          contentStatus: "UNSUPPORTED",
          canResume: false,
        },
      },
    });

    expect(mocks.tx.assessmentResponse.findMany).not.toHaveBeenCalled();

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expectNoStartWrites();
  });

  it("detecta una colisión confirmada con otra evaluación", async () => {
    const f = fixture();

    mocks.transaction.mockRejectedValueOnce(uniqueRequestFailure());

    configureStartScope(f);

    const collision = {
      ...f.row,
      assessmentId: IDS.other,
    };

    mocks.tx.assessmentAttempt.findFirst
      .mockResolvedValueOnce(collision)
      .mockResolvedValueOnce(collision);

    const result = await startAttempt();

    expect(result).toEqual({
      kind: "REJECT",

      code: "ATTEMPT_REQUEST_CONFLICT",
    });

    expect(JSON.stringify(result)).not.toContain(IDS.other);

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    // No bloquear otro padre ni otro intento.

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(6);

    expect(mocks.tx.assessmentVersion.findFirst).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it("rechaza la recuperación si el usuario perdió autorización", async () => {
    mocks.transaction.mockRejectedValueOnce(uniqueRequestFailure());

    configureStartScope(fixture(), 0);

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 403,

      code: "INSUFFICIENT_PERMISSIONS",
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(1);

    expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it("rechaza la recuperación si perdió acceso a la inscripción", async () => {
    mocks.transaction.mockRejectedValueOnce(uniqueRequestFailure());

    configureStartScope(fixture(), 2);

    await expect(startAttempt()).resolves.toEqual({
      kind: "REJECT",

      code: "ASSESSMENT_NOT_FOUND",
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(3);

    expect(mocks.tx.assessmentAttempt.findFirst).not.toHaveBeenCalled();

    expectNoStartWrites();
  });

  it("no afirma inexistencia si falla técnicamente la recuperación", async () => {
    mocks.transaction.mockRejectedValueOnce(uniqueRequestFailure());

    configureStartScope(fixture());

    mocks.tx.assessmentAttempt.findFirst.mockRejectedValueOnce(
      new Error("PRIVATE_RECOVERY_FAILURE"),
    );

    await expect(startAttempt()).rejects.toMatchObject(
      expectTemporaryFailure(),
    );

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expectNoStartWrites();
  });

  it("no inicia una tercera transacción si también falla la recuperación", async () => {
    mocks.transaction
      .mockRejectedValueOnce(uniqueRequestFailure())
      .mockRejectedValueOnce({
        code: "P2034",

        message: "PRIVATE_RECOVERY_DEADLOCK",
      });

    await expect(startAttempt()).rejects.toMatchObject(
      expectTemporaryFailure(),
    );

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expectNoStartWrites();
  });
});

//
// ======================================================
// D2.4.9.A - COMPATIBILIDAD CON PRISMA ADAPTER PG 7.8.0
// ======================================================

function adapterUniqueError(fields: string[], code = "P2002") {
  return {
    code,

    meta: {
      modelName: "AssessmentAttempt",

      driverAdapterError: {
        name: "DriverAdapterError",

        cause: {
          originalCode: "23505",

          originalMessage: "PRIVATE_ADAPTER_UNIQUE_FAILURE",

          kind: "UniqueConstraintViolation",

          constraint: {
            fields,
          },
        },
      },
    },
  };
}

describe("D2.4 - Compatibilidad Prisma Adapter PG", () => {
  // ====================================================
  // UNICIDAD RECONOCIDA
  // ====================================================

  it.each([
    {
      scenario: "requestId anidado",

      error: adapterUniqueError(["enrollment_id", "request_id"]),
    },

    {
      scenario: "number anidado",

      error: adapterUniqueError(["enrollment_id", "assessment_id", "number"]),
    },

    {
      scenario: "OPEN anidado",

      error: adapterUniqueError(["enrollment_id", "assessment_id"]),
    },

    {
      scenario: "23505 anidado en P2010",

      error: adapterUniqueError(["enrollment_id", "request_id"], "P2010"),
    },

    {
      scenario: "metadatos tradicionales y anidados coherentes",

      error: {
        code: "P2002",

        meta: {
          target: ["enrollmentId", "requestId"],

          ...adapterUniqueError(["enrollment_id", "request_id"]).meta,
        },
      },
    },
  ])("reconoce unicidad estructurada: $scenario", async ({ error }) => {
    mocks.transaction.mockRejectedValueOnce(error);

    configureStartScope(fixture());

    mocks.tx.assessmentAttempt.findFirst.mockResolvedValueOnce(null);

    await expect(startAttempt()).rejects.toMatchObject({
      statusCode: 409,

      code: "ATTEMPT_START_CONFLICT",
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    expectNoStartWrites();
  });

  // ====================================================
  // ERRORES TEMPORALES ANIDADOS
  // ====================================================

  it.each(["40001", "40P01", "55P03", "08006"])(
    "reconoce el código original anidado %s",
    async (originalCode) => {
      mocks.transaction.mockRejectedValueOnce({
        code: "P2010",

        meta: {
          driverAdapterError: {
            cause: {
              originalCode,

              originalMessage: "PRIVATE_ADAPTER_FAILURE",
            },
          },
        },
      });

      await expect(startAttempt()).rejects.toMatchObject(
        expectTemporaryFailure(),
      );

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expectNoStartWrites();
    },
  );

  // ====================================================
  // METADATOS INCONSISTENTES O DESCONOCIDOS
  // ====================================================

  it.each([
    {
      scenario: "clave primaria anidada",

      error: adapterUniqueError(["id"]),
    },

    {
      scenario: "campos desconocidos",

      error: adapterUniqueError(["unknown_column"]),
    },

    {
      scenario: "modelo diferente",

      error: {
        code: "P2002",

        meta: {
          ...adapterUniqueError(["enrollment_id", "request_id"]).meta,

          modelName: "User",
        },
      },
    },

    {
      scenario: "restricciones contradictorias",

      error: {
        code: "P2002",

        meta: {
          ...adapterUniqueError(["enrollment_id", "request_id"]).meta,

          target: ["enrollmentId", "assessmentId"],
        },
      },
    },

    {
      scenario: "PK tradicional y requestId anidado",

      error: {
        code: "P2002",

        meta: {
          ...adapterUniqueError(["enrollment_id", "request_id"]).meta,

          target: ["id"],
        },
      },
    },

    {
      scenario: "SQLSTATE contradictorios",

      error: {
        code: "P2010",

        meta: {
          code: "23514",

          driverAdapterError: {
            cause: {
              originalCode: "40001",
            },
          },
        },
      },
    },

    {
      scenario: "23514 anidado",

      error: {
        code: "P2010",

        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "23514",

              originalMessage: "Cupo agotado",
            },
          },
        },
      },
    },

    {
      scenario: "estructura incompleta",

      error: {
        code: "P2002",

        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "23505",

              kind: "UniqueConstraintViolation",
            },
          },
        },
      },
    },
  ])("rechaza metadatos no fiables: $scenario", async ({ error }) => {
    mocks.transaction.mockRejectedValueOnce(error);

    await expect(startAttempt()).rejects.toMatchObject(
      expectUnexpectedStartFailure(),
    );

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.tx.$queryRaw).not.toHaveBeenCalled();

    expectNoStartWrites();
  });
});
