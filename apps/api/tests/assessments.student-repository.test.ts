import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../src/generated/prisma/client.js";
import { studentAssessmentRepository } from "../src/modules/assessments/assessment.student-repository.js";
import {
  studentAssessmentSelect,
  type StudentAssessmentRow,
} from "../src/modules/assessments/assessment.student-projection.js";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  execute: vi.fn(),
  query: vi.fn(),
  enrollment: vi.fn(),
  count: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: PostgreSQL no está permitido en las pruebas simuladas de repositorio D1.",
  );
});

vi.mock("pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Acceso directo a PostgreSQL no permitido.",
  );
});

const userId = "11111111-1111-4111-8111-111111111111";
const courseId = "22222222-2222-4222-8222-222222222222";
const enrollmentId = "33333333-3333-4333-8333-333333333333";
const assessmentId = "44444444-4444-4444-8444-444444444444";
const levelId = "55555555-5555-4555-8555-555555555555";
const unitId = "66666666-6666-4666-8666-666666666666";
const versionId = "77777777-7777-4777-8777-777777777777";
const attemptId = "88888888-8888-4888-8888-888888888888";
const now = new Date("2026-11-30T19:00:00.000Z");
const before = new Date("2026-11-30T18:00:00.000Z");
const after = new Date("2026-11-30T20:00:00.000Z");
const pagination = {
  page: 1,
  pageSize: 20,
};

const hierarchy = {
  status: "PUBLISHED",
  deletedAt: null,
};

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

    publishedVersion: {
      id: versionId,
      assessmentId,
      number: 1,
      title: "Evaluación de Kaqchikel",
      instructions: "Selecciona la respuesta correcta.",
      passMark: new Prisma.Decimal("70.00"),
      maxAttempts: 2,
      opensAt: null,
      closesAt: null,
      solutionPolicy: "NEVER",
      releaseAt: null,
      sealedAt: before,
    },

    attempts: [],
    _count: { attempts: 0 },

    ...changes,
  };
}

function expectedVisibility() {
  return {
    courseId,
    scope: "UNIT",
    retention: "HIGHEST",

    course: { is: hierarchy },
    level: { is: hierarchy },
    unit: { is: hierarchy },

    OR: [
      {
        status: "PUBLISHED",
      },
      {
        status: "ARCHIVED",

        attempts: {
          some: {
            enrollmentId,
            state: "OPEN",

            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        },
      },
    ],
  };
}

// La transacción simulada no ofrece métodos
// create, update, delete ni upsert.

const tx = {
  $executeRaw: mocks.execute,
  $queryRaw: mocks.query,

  enrollment: {
    findFirst: mocks.enrollment,
  },

  assessment: {
    count: mocks.count,
    findMany: mocks.findMany,
    findFirst: mocks.findFirst,
  },
};

beforeAll(async () => {
  const { prisma } = await import("../src/lib/prisma.js");

  if (
    !vi.isMockFunction(prisma.$transaction) ||
    prisma.$transaction !== mocks.transaction
  ) {
    throw new Error(
      "TEST_ISOLATION_VIOLATION: Prisma no está correctamente simulado en D1.",
    );
  }
});

beforeEach(() => {
  vi.resetAllMocks();

  mocks.execute.mockResolvedValue(0);

  mocks.query.mockResolvedValue([{ now }]);

  mocks.enrollment.mockResolvedValue({
    id: enrollmentId,
    courseId,
  });

  mocks.count.mockResolvedValue(1);

  mocks.findMany.mockResolvedValue([makeRow()]);

  mocks.findFirst.mockResolvedValue(makeRow());

  mocks.transaction.mockImplementation(
    async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx),
  );
});

describe("D1 - transacciones de solo lectura", () => {
  it.each(["list", "detail"] as const)(
    "utiliza RepeatableRead y READ ONLY en %s",
    async (operation) => {
      if (operation === "list") {
        await studentAssessmentRepository.list(courseId, userId, pagination);
      } else {
        await studentAssessmentRepository.detail(assessmentId, userId);
      }

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

      expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "RepeatableRead",
      });

      expect(mocks.execute).toHaveBeenCalledTimes(1);

      expect(String(mocks.execute.mock.calls[0]?.[0])).toBe(
        "SET TRANSACTION READ ONLY",
      );

      expect(mocks.execute.mock.invocationCallOrder[0]!).toBeLessThan(
        mocks.query.mock.invocationCallOrder[0]!,
      );

      expect(mocks.query.mock.invocationCallOrder[0]!).toBeLessThan(
        mocks.enrollment.mock.invocationCallOrder[0]!,
      );
    },
  );

  it("utiliza el reloj de PostgreSQL", async () => {
    const result = await studentAssessmentRepository.list(
      courseId,
      userId,
      pagination,
    );

    expect(mocks.query).toHaveBeenCalledTimes(1);

    expect(String(mocks.query.mock.calls[0]?.[0])).toContain(
      "clock_timestamp()",
    );

    expect(result?.serverNow).toBe(now.toISOString());
  });

  it.each([[], [{ now: new Date("invalid") }]].map((rows) => ({ rows })))(
    "rechaza un reloj inválido o inexistente",
    async ({ rows }) => {
      mocks.query.mockResolvedValue(rows);

      await expect(
        studentAssessmentRepository.list(courseId, userId, pagination),
      ).rejects.toThrow("STUDENT_ASSESSMENT_CLOCK_FAILED");

      expect(mocks.enrollment).not.toHaveBeenCalled();

      expect(mocks.findMany).not.toHaveBeenCalled();
    },
  );
});

describe("D1 - listado de evaluaciones", () => {
  it("resuelve la inscripción del USER activo", async () => {
    await studentAssessmentRepository.list(courseId, userId, pagination);

    expect(mocks.enrollment).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId,
        user: {
          is: {
            role: "USER",
            status: "ACTIVE",
          },
        },
        courseId,
        course: {
          is: hierarchy,
        },
      },
      select: {
        id: true,
        courseId: true,
      },
    });
  });

  it("no consulta evaluaciones sin inscripción autorizada", async () => {
    mocks.enrollment.mockResolvedValue(null);

    const result = await studentAssessmentRepository.list(
      courseId,
      userId,
      pagination,
    );

    expect(result).toBeNull();

    expect(mocks.count).not.toHaveBeenCalled();

    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("filtra jerarquía y visibilidad antes de paginar", async () => {
    await studentAssessmentRepository.list(courseId, userId, pagination);

    expect(mocks.count).toHaveBeenCalledExactlyOnceWith({
      where: expectedVisibility(),
    });

    expect(mocks.findMany).toHaveBeenCalledExactlyOnceWith({
      where: expectedVisibility(),

      select: studentAssessmentSelect(enrollmentId),

      orderBy: [{ createdAt: "desc" }, { id: "desc" }],

      skip: 0,
      take: 20,
    });
  });

  it("aplica correctamente la paginación", async () => {
    mocks.count.mockResolvedValue(47);

    const result = await studentAssessmentRepository.list(courseId, userId, {
      page: 3,
      pageSize: 10,
    });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 20,
        take: 10,
      }),
    );

    expect(result?.pagination).toEqual({
      page: 3,
      pageSize: 10,
      totalItems: 47,
      totalPages: 5,
    });
  });

  it("devuelve un listado vacío autorizado", async () => {
    mocks.count.mockResolvedValue(0);

    mocks.findMany.mockResolvedValue([]);

    const result = await studentAssessmentRepository.list(
      courseId,
      userId,
      pagination,
    );

    expect(result).toEqual({
      assessments: [],
      pagination: {
        page: 1,
        pageSize: 20,
        totalItems: 0,
        totalPages: 0,
      },
      serverNow: now.toISOString(),
    });
  });

  it("devuelve condiciones y oportunidades propias", async () => {
    const result = await studentAssessmentRepository.list(
      courseId,
      userId,
      pagination,
    );

    expect(result?.assessments).toHaveLength(1);

    expect(result?.assessments[0]).toMatchObject({
      id: assessmentId,
      courseId,
      availability: "AVAILABLE",
      attemptsConsumed: 0,
      remainingAttempts: 2,
      canStart: true,
      canResume: false,
      resumableAttempt: null,
    });
  });

  it("devuelve archivada con intento vigente", async () => {
    const row = makeRow();

    mocks.findMany.mockResolvedValue([
      makeRow({
        status: "ARCHIVED",

        attempts: [
          {
            id: attemptId,
            number: 1,
            versionId,
            revision: 1,
            startedAt: before,
            expiresAt: after,
            version: row.publishedVersion!,
          },
        ],

        _count: { attempts: 1 },
      }),
    ]);

    const result = await studentAssessmentRepository.list(
      courseId,
      userId,
      pagination,
    );

    expect(result?.assessments[0]).toMatchObject({
      status: "ARCHIVED",
      availability: "RESUMABLE",
      canStart: false,
      canResume: true,

      resumableAttempt: {
        id: attemptId,
        versionId,
        expiresAt: after.toISOString(),
      },
    });
  });

  it("rechaza inconsistencias entre filtro y proyección", async () => {
    mocks.findMany.mockResolvedValue([
      makeRow({
        status: "ARCHIVED",
      }),
    ]);

    await expect(
      studentAssessmentRepository.list(courseId, userId, pagination),
    ).rejects.toThrow("STUDENT_ASSESSMENT_VISIBILITY_MISMATCH");
  });
});

describe("D1 - detalle de evaluación", () => {
  it("deriva la inscripción desde la evaluación solicitada", async () => {
    await studentAssessmentRepository.detail(assessmentId, userId);

    expect(mocks.enrollment).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId,
        user: {
          is: {
            role: "USER",
            status: "ACTIVE",
          },
        },
        course: {
          is: {
            ...hierarchy,
            assessments: {
              some: {
                id: assessmentId,
              },
            },
          },
        },
      },
      select: {
        id: true,
        courseId: true,
      },
    });
  });

  it("no consulta detalle sin inscripción propia", async () => {
    mocks.enrollment.mockResolvedValue(null);

    const result = await studentAssessmentRepository.detail(
      assessmentId,
      userId,
    );

    expect(result).toBeNull();

    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it("aplica los mismos filtros del listado", async () => {
    await studentAssessmentRepository.detail(assessmentId, userId);

    expect(mocks.findFirst).toHaveBeenCalledExactlyOnceWith({
      where: {
        ...expectedVisibility(),
        id: assessmentId,
      },

      select: studentAssessmentSelect(enrollmentId),
    });
  });

  it("devuelve null si la evaluación no es visible", async () => {
    mocks.findFirst.mockResolvedValue(null);

    const result = await studentAssessmentRepository.detail(
      assessmentId,
      userId,
    );

    expect(result).toBeNull();
  });

  it("devuelve el detalle con hora del servidor", async () => {
    const result = await studentAssessmentRepository.detail(
      assessmentId,
      userId,
    );

    expect(result).toMatchObject({
      assessment: {
        id: assessmentId,
        availability: "AVAILABLE",
        attemptsConsumed: 0,
        remainingAttempts: 2,
      },
      serverNow: now.toISOString(),
    });

    expect(mocks.count).not.toHaveBeenCalled();

    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rechaza una versión publicada inconsistente", async () => {
    mocks.findFirst.mockResolvedValue(
      makeRow({
        publishedVersion: null,
      }),
    );

    await expect(
      studentAssessmentRepository.detail(assessmentId, userId),
    ).rejects.toThrow("STUDENT_ASSESSMENT_INVALID_SOURCE");
  });

  it("rechaza inconsistencias de visibilidad", async () => {
    mocks.findFirst.mockResolvedValue(
      makeRow({
        status: "ARCHIVED",
      }),
    );

    await expect(
      studentAssessmentRepository.detail(assessmentId, userId),
    ).rejects.toThrow("STUDENT_ASSESSMENT_VISIBILITY_MISMATCH");
  });
});
