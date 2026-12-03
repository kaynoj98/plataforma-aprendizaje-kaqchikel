import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AppError } from "../src/errors/app-error.js";

import type {
  AttemptConditionsDto,
  AttemptDetailDataDto,
  AttemptErrorCode,
  ResolvableAttemptIdentityDto,
  StartAttemptDataDto,
  ReplayAttemptDataDto,
} from "../src/modules/assessments/assessment.attempt-dto.js";

// ====================================================
// AISLAMIENTO
// ====================================================

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  detail: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: No se permite inicializar PostgreSQL durante D2.5.3.",
  );
});

// Conservar el clasificador real de infraestructura.
// Sustituir únicamente el repositorio de escritura.

vi.mock(
  "../src/modules/assessments/assessment.attempt-repository.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/modules/assessments/assessment.attempt-repository.js")
      >();

    return {
      ...actual,
      assessmentAttemptRepository: {
        start: mocks.start,
      },
    };
  },
);

vi.mock(
  "../src/modules/assessments/assessment.attempt-read-repository.js",
  () => ({
    assessmentAttemptReadRepository: {
      detail: mocks.detail,
    },
  }),
);

import { assessmentAttemptService } from "../src/modules/assessments/assessment.attempt-service.js";

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: Prisma no está correctamente simulado.",
    );
  }
});

beforeEach(() => {
  vi.resetAllMocks();

  mocks.transaction.mockImplementation(() => {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: El servicio no debe iniciar transacciones.",
    );
  });
});

afterEach(() => {
  expect(mocks.transaction).not.toHaveBeenCalled();
});

// ====================================================
// DATOS SINTÉTICOS
// ====================================================

const ids = {
  attempt: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  assessment: "44444444-4444-4444-8444-444444444444",
  version: "77777777-7777-4777-8777-777777777777",
  request: "88888888-8888-4888-8888-888888888888",
  user: "99999999-9999-4999-8999-999999999999",
  question: "22222222-2222-4222-8222-222222222222",
};

const PRIVATE_MARKER = "PRIVATE_SYNTHETIC_SECRET";

const version: AttemptConditionsDto = {
  id: ids.version,
  number: 1,
  title: "Saludos básicos",
  instructions: "Selecciona la respuesta correcta.",
  passMark: "70.00",
  maxAttempts: 2,
  opensAt: null,
  closesAt: null,
  solutionPolicy: "NEVER",
  releaseAt: null,
};

const serverNow = "2026-11-30T16:00:00.000Z";

const openAttempt: ResolvableAttemptIdentityDto = {
  id: ids.attempt,
  assessmentId: ids.assessment,
  versionId: ids.version,
  number: 1,
  revision: 1,
  state: "OPEN",
  effectiveState: "OPEN",
  contentStatus: "RESOLVABLE",
  canResume: true,
  startedAt: "2026-11-30T15:30:00.000Z",
  expiresAt: "2026-11-30T17:00:00.000Z",
};

const created: StartAttemptDataDto = {
  outcome: "CREATED",
  attempt: openAttempt,
  version,
  serverNow,
};

const replayed: ReplayAttemptDataDto = {
  outcome: "REPLAYED",
  attempt: openAttempt,
  version,
  serverNow,
};

const resolvableDetail: AttemptDetailDataDto = {
  attempt: openAttempt,
  version,
  serverNow,
  questions: [
    {
      id: ids.question,
      type: "MULTIPLE_CHOICE",
      prompt: "¿Ütz awäch?",
      options: [
        { key: "c1", label: "Ütz" },
        { key: "c2", label: "Matyöx" },
      ],
    },
  ],
  responses: [
    {
      questionId: ids.question,
      answer: {
        optionKey: "c1",
      },
    },
  ],
};

const details: {
  name: string;
  data: AttemptDetailDataDto;
}[] = [
  {
    name: "OPEN resoluble",
    data: resolvableDetail,
  },
  {
    name: "OPEN no compatible",
    data: {
      attempt: {
        ...openAttempt,
        state: "OPEN",
        effectiveState: "OPEN",
        contentStatus: "UNSUPPORTED",
        canResume: false,
      },
      version,
      serverNow,
      questions: null,
      responses: null,
    },
  },
  {
    name: "OPEN efectivamente vencido",
    data: {
      attempt: {
        ...openAttempt,
        state: "OPEN",
        effectiveState: "EXPIRED",
        contentStatus: "CLOSED",
        canResume: false,
      },
      version,
      serverNow: "2026-11-30T17:00:00.000Z",
      questions: null,
      responses: null,
    },
  },
  {
    name: "SUBMITTED",
    data: {
      attempt: {
        ...openAttempt,
        revision: 2,
        state: "SUBMITTED",
        effectiveState: "SUBMITTED",
        contentStatus: "CLOSED",
        canResume: false,
      },
      version,
      serverNow,
      questions: null,
      responses: null,
    },
  },
  {
    name: "EXPIRED",
    data: {
      attempt: {
        ...openAttempt,
        revision: 2,
        state: "EXPIRED",
        effectiveState: "EXPIRED",
        contentStatus: "CLOSED",
        canResume: false,
      },
      version,
      serverNow: "2026-11-30T17:00:00.000Z",
      questions: null,
      responses: null,
    },
  },
];

// ====================================================
// FUNCIONES AUXILIARES
// ====================================================

function start() {
  return assessmentAttemptService.start(ids.assessment, ids.user, ids.request);
}

function detail() {
  return assessmentAttemptService.detail(ids.attempt, ids.user);
}

async function expectPublicError(
  result: Promise<unknown>,
  status: number,
  code: AttemptErrorCode,
  expectedDetails?: unknown,
) {
  const failure: unknown = await result.then(
    () => {
      throw new Error("Se esperaba un rechazo del servicio.");
    },
    (error: unknown) => error,
  );

  expect(failure).toBeInstanceOf(AppError);

  if (!(failure instanceof AppError)) {
    throw new Error("El servicio no produjo un AppError.");
  }

  expect(failure.statusCode).toBe(status);
  expect(failure.code).toBe(code);
  expect(failure.message.length).toBeGreaterThan(0);

  expect(failure.details).toStrictEqual(expectedDetails);

  const publicError = JSON.stringify({
    code: failure.code,
    message: failure.message,
    details: failure.details,
  });

  expect(publicError).not.toContain(PRIVATE_MARKER);

  return failure;
}

// ====================================================
// INICIO Y REPLAY
// ====================================================

describe("D2.5.3 - Inicio y replay", () => {
  it.each([created, replayed])(
    "preserva el resultado $outcome",
    async (data) => {
      mocks.start.mockResolvedValue({
        kind: "SUCCESS",
        data,
      });

      await expect(start()).resolves.toStrictEqual(data);

      expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
        ids.assessment,
        ids.user,
        ids.request,
      );

      expect(mocks.detail).not.toHaveBeenCalled();
    },
  );
});

// ====================================================
// CONSULTA DEL INTENTO
// ====================================================

describe("D2.5.3 - Consulta del intento", () => {
  it.each(details)("preserva los datos de $name", async ({ data }) => {
    mocks.detail.mockResolvedValue(data);

    await expect(detail()).resolves.toStrictEqual(data);

    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(ids.attempt, ids.user);

    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("devuelve 404 cuando no existe acceso al intento", async () => {
    mocks.detail.mockResolvedValue(null);

    await expectPublicError(detail(), 404, "ASSESSMENT_ATTEMPT_NOT_FOUND");

    expect(mocks.detail).toHaveBeenCalledTimes(1);
    expect(mocks.start).not.toHaveBeenCalled();
  });
});

// ====================================================
// RECHAZOS ACADÉMICOS
// ====================================================

describe("D2.5.3 - Rechazos académicos", () => {
  const cases = [
    ["ASSESSMENT_NOT_FOUND", 404],
    ["ATTEMPT_REQUEST_CONFLICT", 409],
    ["ASSESSMENT_NOT_YET_OPEN", 409],
    ["ASSESSMENT_CLOSED", 409],
    ["ASSESSMENT_ATTEMPTS_EXHAUSTED", 409],
    ["ASSESSMENT_CONTENT_UNSUPPORTED", 409],
  ] as const;

  it.each(cases)("convierte %s a HTTP %i", async (code, status) => {
    mocks.start.mockResolvedValue({
      kind: "REJECT",
      code,
      privateField: PRIVATE_MARKER,
    });

    await expectPublicError(start(), status, code);

    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("devuelve exclusivamente el UUID del intento abierto", async () => {
    mocks.start.mockResolvedValue({
      kind: "REJECT",
      code: "ATTEMPT_ALREADY_OPEN",
      attemptId: ids.attempt.toUpperCase(),
      privateField: PRIVATE_MARKER,
    });

    await expectPublicError(start(), 409, "ATTEMPT_ALREADY_OPEN", {
      attemptId: ids.attempt,
    });

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("rechaza un identificador de intento abierto inválido", async () => {
    mocks.start.mockResolvedValue({
      kind: "REJECT",
      code: "ATTEMPT_ALREADY_OPEN",
      attemptId: PRIVATE_MARKER,
    });

    await expectPublicError(
      start(),
      500,
      "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
    );

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });
});

// ====================================================
// ERRORES ESPECÍFICOS DEL INICIO
// ====================================================

describe("D2.5.3 - Errores específicos de inicio", () => {
  it("sanitiza la pérdida de autorización", async () => {
    mocks.start.mockRejectedValue(
      new AppError(403, "INSUFFICIENT_PERMISSIONS", PRIVATE_MARKER, {
        secret: PRIVATE_MARKER,
      }),
    );

    await expectPublicError(start(), 403, "INSUFFICIENT_PERMISSIONS");

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("conserva la instrucción de reutilizar la clave original", async () => {
    mocks.start.mockRejectedValue(
      new AppError(409, "ATTEMPT_START_CONFLICT", PRIVATE_MARKER, {
        secret: PRIVATE_MARKER,
      }),
    );

    const error = await expectPublicError(
      start(),
      409,
      "ATTEMPT_START_CONFLICT",
    );

    expect(error.message).toContain("Conserva la clave original");

    expect(mocks.start).toHaveBeenCalledTimes(1);
  });
});

// ====================================================
// SANITIZACIÓN E INFRAESTRUCTURA
// ====================================================

describe.each(["START", "READ"] as const)(
  "D2.5.3 - Infraestructura %s",
  (operation) => {
    const repository = operation === "START" ? mocks.start : mocks.detail;

    const otherRepository = operation === "START" ? mocks.detail : mocks.start;

    const invoke = operation === "START" ? start : detail;

    const unexpectedCode: AttemptErrorCode =
      operation === "START"
        ? "ASSESSMENT_ATTEMPT_START_FAILED"
        : "ASSESSMENT_ATTEMPT_READ_FAILED";

    function expectSingleCall() {
      expect(repository).toHaveBeenCalledTimes(1);
      expect(otherRepository).not.toHaveBeenCalled();
    }

    const temporaryCases = [
      {
        name: "Prisma P1001",
        error: {
          code: "P1001",
          message: PRIVATE_MARKER,
        },
      },
      {
        name: "Prisma P2034",
        error: {
          code: "P2034",
          message: PRIVATE_MARKER,
        },
      },
      {
        name: "PostgreSQL 40P01",
        error: {
          code: "40P01",
          message: PRIVATE_MARKER,
        },
      },
      {
        name: "Prisma P2010 con SQLSTATE 40001",
        error: {
          code: "P2010",
          meta: {
            code: "40001",
            message: PRIVATE_MARKER,
          },
        },
      },
    ];

    it.each(temporaryCases)(
      "sanitiza indisponibilidad temporal: $name",
      async ({ error }) => {
        repository.mockRejectedValue(error);

        const failure = await expectPublicError(
          invoke(),
          503,
          "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
        );

        if (operation === "START") {
          expect(failure.message).toContain("misma clave de inicio");
        }

        expectSingleCall();
      },
    );

    it("sanitiza errores de integridad conocidos", async () => {
      repository.mockRejectedValue(
        new AppError(
          500,
          "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
          PRIVATE_MARKER,
          { secret: PRIVATE_MARKER },
        ),
      );

      await expectPublicError(
        invoke(),
        500,
        "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
      );

      expectSingleCall();
    });

    it("sanitiza errores temporales ya clasificados", async () => {
      repository.mockRejectedValue(
        new AppError(
          503,
          "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
          PRIVATE_MARKER,
          { secret: PRIVATE_MARKER },
        ),
      );

      await expectPublicError(
        invoke(),
        503,
        "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
      );

      expectSingleCall();
    });

    const unexpectedCases = [
      {
        name: "Error con mensaje técnico",
        error: new Error(`P2034 40001 ${PRIVATE_MARKER}`),
      },
      {
        name: "SQLSTATE 23514",
        error: {
          code: "23514",
          message: PRIVATE_MARKER,
        },
      },
      {
        name: "Unicidad reconocida sin resolución",
        error: {
          code: "23505",
          constraint: "official_one_open",
          message: PRIVATE_MARKER,
        },
      },
      {
        name: "AppError desconocido",
        error: new AppError(418, "UNKNOWN_PRIVATE_ERROR", PRIVATE_MARKER, {
          secret: PRIVATE_MARKER,
        }),
      },
      {
        name: "AppError con estado incompatible",
        error: new AppError(
          400,
          "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
          PRIVATE_MARKER,
        ),
      },
    ];

    it.each(unexpectedCases)(
      "sanitiza fallo inesperado: $name",
      async ({ error }) => {
        repository.mockRejectedValue(error);

        await expectPublicError(invoke(), 500, unexpectedCode);

        expectSingleCall();
      },
    );
  },
);
