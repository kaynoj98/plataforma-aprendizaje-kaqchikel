import { describe, expect, it, vi } from "vitest";
import {
  decideAttemptStart,
  effectiveAttemptState,
  inspectAttemptContent,
  parseAttemptContext,
  parseAttemptVersion,
  parseHistoricalAttempt,
} from "../src/modules/assessments/assessment.attempt-policy.js";
import type { AttemptStartInput } from "../src/modules/assessments/assessment.attempt-policy.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-30T18:00:00.000Z");
const before = new Date("2026-11-30T17:00:00.000Z");
const after = new Date("2026-11-30T19:00:00.000Z");
function fixture() {
  const context = {
    assessment: {
      id: id(1),
      courseId: id(2),
      scope: "UNIT",
      retention: "HIGHEST",
      status: "PUBLISHED",
      publishedVersionId: id(3),
    },
    enrollment: { id: id(4), courseId: id(2) },
    serverNow: now,
  };
  const version = {
    id: id(3),
    assessmentId: id(1),
    number: 1,
    title: "Saludos básicos",
    instructions: "Selecciona.",
    passMark: "70.00",
    maxAttempts: 2,
    algorithm: "official-v1",
    sealedAt: before,
    opensAt: null as Date | null,
    closesAt: null as Date | null,
    solutionPolicy: "NEVER",
    releaseAt: null as Date | null,
  };
  const attempt = {
    id: id(5),
    assessmentId: id(1),
    courseId: id(2),
    enrollmentId: id(4),
    versionId: id(3),
    requestId: id(6),
    number: 1,
    revision: 1,
    state: "OPEN",
    startedAt: before,
    expiresAt: null as Date | null,
  };
  const questions = [
    {
      id: id(7),
      versionId: id(3),
      type: "MULTIPLE_CHOICE",
      position: 0,
      prompt: "¿Ütz awäch?",
      mediaId: null as string | null,
      hasMediaSnapshot: false,
      pairCount: 0,
      options: [
        { id: id(8), questionId: id(7), position: 0, label: "Ütz" },
        { id: id(9), questionId: id(7), position: 1, label: "Matyöx" },
      ],
    },
  ];
  return { context, version, attempt, questions };
}
type Fixture = ReturnType<typeof fixture>;
function start(
  f: Fixture,
  overrides: Partial<AttemptStartInput> = {},
): AttemptStartInput {
  return {
    context: f.context,
    requestId: id(10),
    replay: null,
    openAttempts: [],
    publishedVersion: f.version,
    questions: f.questions,
    attemptsConsumed: 0,
    ...overrides,
  };
}
function inspect(f: Fixture) {
  return inspectAttemptContent(
    parseAttemptVersion(f.version, id(1)),
    f.questions,
  );
}
function integrity(work: () => unknown) {
  expect(work).toThrow(
    expect.objectContaining({
      code: "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
      statusCode: 500,
      details: undefined,
      message: "No fue posible verificar la integridad del intento.",
    }),
  );
}

describe("estado efectivo con reloj explícito", () => {
  it.each([
    ["OPEN", null, 1, "OPEN"],
    ["OPEN", after, 1, "OPEN"],
    ["OPEN", now, 1, "EXPIRED"],
    ["OPEN", new Date(now.getTime() - 1), 1, "EXPIRED"],
    ["SUBMITTED", null, 2, "SUBMITTED"],
    ["SUBMITTED", after, 2, "SUBMITTED"],
    ["EXPIRED", now, 2, "EXPIRED"],
  ] as const)(
    "%s / %s / revisión %s → %s",
    (state, expiresAt, revision, expected) => {
      const attempt = { ...fixture().attempt, state, expiresAt, revision };
      expect(effectiveAttemptState(attempt, now)).toBe(expected);
      expect(attempt.state).toBe(state);
      expect(attempt.revision).toBe(revision);
    },
  );
  it.each([
    { state: "CLOSED" },
    { state: "UNKNOWN_SECRET" },
    { revision: 0 },
    { revision: 2147483648 },
    { number: 0 },
    { number: 1.5 },
    { expiresAt: before },
    { startedAt: after },
    { startedAt: new Date(NaN) },
    { expiresAt: "2026-11-30" },
    { state: "EXPIRED", revision: 2 },
    { state: "EXPIRED", revision: 2, expiresAt: after },
    { state: "SUBMITTED", revision: 1 },
    { id: "SECRET_INVALID" },
  ])("rechaza estado/identidad corruptos %#", (patch) => {
    integrity(() =>
      effectiveAttemptState({ ...fixture().attempt, ...patch }, now),
    );
  });
  it("rechaza reloj inválido", () =>
    integrity(() => effectiveAttemptState(fixture().attempt, new Date(NaN))));
  it("no consulta Date.now ni Math.random", () => {
    const f = fixture();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("CLOCK_FORBIDDEN");
    });
    const random = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("RANDOM_FORBIDDEN");
    });
    try {
      expect(decideAttemptStart(start(f)).kind).toBe("CREATE");
    } finally {
      clock.mockRestore();
      random.mockRestore();
    }
  });
});

describe("condiciones y referencias históricas", () => {
  it("conserva versión anterior y condiciones diferentes del piloto", () => {
    const f = fixture();
    f.context.assessment.publishedVersionId = id(99);
    f.version.maxAttempts = 5;
    f.version.passMark = "82.5";
    const result = parseHistoricalAttempt(
      parseAttemptContext(f.context),
      f.attempt,
      f.version,
    );
    expect(result.version).toMatchObject({
      id: id(3),
      maxAttempts: 5,
      passMark: "82.50",
    });
  });
  it.each([
    { assessmentId: id(99) },
    { courseId: id(99) },
    { enrollmentId: id(99) },
    { versionId: id(99) },
    { expiresAt: after },
  ])("rechaza referencias de intento incorrectas %#", (patch) => {
    const f = fixture();
    integrity(() =>
      parseHistoricalAttempt(
        parseAttemptContext(f.context),
        { ...f.attempt, ...patch },
        f.version,
      ),
    );
  });
  it.each([
    { assessmentId: id(99) },
    { sealedAt: null },
    { sealedAt: now },
    { number: 0 },
    { maxAttempts: 0 },
    { passMark: "100.01" },
    { passMark: "-1" },
    { passMark: "70.001" },
    { passMark: 70 },
    { opensAt: now },
    { title: " " },
    { instructions: "\u0000SECRET" },
    { title: "x".repeat(201) },
    { instructions: "x".repeat(5001) },
    { opensAt: after, closesAt: now },
    { solutionPolicy: "NEVER", releaseAt: after },
    { solutionPolicy: "AFTER_RELEASE" },
    { algorithm: "" },
  ])("rechaza versión histórica incoherente %#", (patch) => {
    const f = fixture();
    integrity(() =>
      parseHistoricalAttempt(parseAttemptContext(f.context), f.attempt, {
        ...f.version,
        ...patch,
      }),
    );
  });
  it.each(["0", "0.01", "99.99", "100.00"])(
    "acepta umbral histórico SQL %s",
    (passMark) => {
      const f = fixture();
      expect(
        parseAttemptVersion({ ...f.version, passMark }, id(1)).passMark,
      ).toMatch(/^\d+\.\d{2}$/);
    },
  );
  it("acepta AFTER_RELEASE con liberación exactamente al cierre", () => {
    const f = fixture();
    expect(
      parseAttemptVersion(
        {
          ...f.version,
          closesAt: after,
          releaseAt: after,
          solutionPolicy: "AFTER_RELEASE",
        },
        id(1),
      ).releaseAt,
    ).toEqual(after);
  });
  it("rechaza inscripción de otro curso", () => {
    const f = fixture();
    f.context.enrollment.courseId = id(99);
    integrity(() => parseAttemptContext(f.context));
  });
});

describe("decisión pura de inicio y replay", () => {
  it("propone creación sin fabricar UUID ni fechas", () => {
    const f = fixture();
    expect(decideAttemptStart(start(f))).toEqual({
      kind: "CREATE",
      versionId: id(3),
      number: 1,
      expire: null,
    });
  });
  it.each([
    [new Date(now.getTime() + 1), null, 0, "ASSESSMENT_NOT_YET_OPEN"],
    [now, null, 0, "CREATE"],
    [before, after, 0, "CREATE"],
    [null, now, 0, "ASSESSMENT_CLOSED"],
    [null, new Date(now.getTime() - 1), 0, "ASSESSMENT_CLOSED"],
    [null, null, 2, "ASSESSMENT_ATTEMPTS_EXHAUSTED"],
  ] as const)(
    "apertura %s, cierre %s, consumo %s",
    (opensAt, closesAt, consumed, expected) => {
      const f = fixture();
      f.version.opensAt = opensAt;
      f.version.closesAt = closesAt;
      const decision = decideAttemptStart(
        start(f, { attemptsConsumed: consumed }),
      );
      expect(decision.kind === "REJECT" ? decision.code : decision.kind).toBe(
        expected,
      );
    },
  );
  it("cuenta oportunidades de versiones anteriores", () => {
    const f = fixture();
    f.version.number = 3;
    expect(decideAttemptStart(start(f, { attemptsConsumed: 1 }))).toMatchObject(
      { kind: "CREATE", number: 2 },
    );
  });
  it.each(["OPEN", "SUBMITTED", "EXPIRED"])(
    "replay %s conserva ID sin consumir",
    (state) => {
      const f = fixture();
      f.attempt.state = state;
      if (state !== "OPEN") f.attempt.revision = 2;
      if (state === "EXPIRED") {
        f.attempt.expiresAt = now;
        f.version.closesAt = now;
      }
      f.context.assessment.status = "ARCHIVED";
      const original = structuredClone(f);
      expect(
        decideAttemptStart(
          start(f, { requestId: id(6), replay: f, attemptsConsumed: 999 }),
        ),
      ).toEqual({ kind: "REPLAY", attemptId: id(5) });
      expect(f).toEqual(original);
    },
  );
  it("replay de OPEN vencido no propone materialización", () => {
    const f = fixture();
    f.attempt.expiresAt = now;
    f.version.closesAt = now;
    expect(
      decideAttemptStart(start(f, { requestId: id(6), replay: f })),
    ).toEqual({ kind: "REPLAY", attemptId: id(5) });
  });
  it("colisión en la misma inscripción no revela otra evaluación", () => {
    const f = fixture();
    f.attempt.assessmentId = id(99);
    expect(
      decideAttemptStart(start(f, { requestId: id(6), replay: f })),
    ).toEqual({
      kind: "REJECT",
      code: "ATTEMPT_REQUEST_CONFLICT",
      expire: null,
    });
  });
  it("no acepta un lookup idempotente de otra inscripción", () => {
    const f = fixture();
    f.attempt.enrollmentId = id(99);
    integrity(() =>
      decideAttemptStart(start(f, { requestId: id(6), replay: f })),
    );
  });
  it.each(["PUBLISHED", "ARCHIVED"])(
    "OPEN propio con otra clave prevalece sobre %s/cupo",
    (status) => {
      const f = fixture();
      f.context.assessment.status = status;
      f.version.maxAttempts = 1;
      expect(
        decideAttemptStart(
          start(f, { openAttempts: [f], attemptsConsumed: 2 }),
        ),
      ).toEqual({
        kind: "REJECT",
        code: "ATTEMPT_ALREADY_OPEN",
        attemptId: id(5),
        expire: null,
      });
    },
  );
  it("OPEN incompatible tampoco permite saltar a otro intento", () => {
    const f = fixture();
    f.questions[0]!.type = "WRITING";
    expect(decideAttemptStart(start(f, { openAttempts: [f] }))).toMatchObject({
      code: "ATTEMPT_ALREADY_OPEN",
    });
  });
  it.each(["DRAFT", "ARCHIVED"])(
    "%s sin intento vigente no inicia",
    (status) => {
      const f = fixture();
      f.context.assessment.status = status;
      const context = {
        ...f.context,
        assessment: {
          ...f.context.assessment,
          publishedVersionId: status === "DRAFT" ? null : id(3),
        },
      };
      expect(decideAttemptStart(start(f, { context }))).toEqual({
        kind: "REJECT",
        code: "ASSESSMENT_NOT_FOUND",
        expire: null,
      });
    },
  );
  it.each([{ scope: "COURSE" }, { retention: "LATEST" }])(
    "fuera de piloto no visible %#",
    (patch) => {
      const f = fixture();
      Object.assign(f.context.assessment, patch);
      expect(decideAttemptStart(start(f))).toMatchObject({
        code: "ASSESSMENT_NOT_FOUND",
      });
    },
  );
  it("rechaza puntero de publicación incoherente", () => {
    const f = fixture();
    f.context.assessment.publishedVersionId = id(99);
    integrity(() => decideAttemptStart(start(f)));
  });
  it("rechaza múltiples OPEN", () => {
    const f = fixture();
    integrity(() => decideAttemptStart(start(f, { openAttempts: [f, f] })));
  });
  it.each([-1, 1.5, NaN, 2147483648])(
    "rechaza conteo inválido %s",
    (attemptsConsumed) => {
      integrity(() =>
        decideAttemptStart(start(fixture(), { attemptsConsumed })),
      );
    },
  );
  it("rechaza lookup OPEN que ocultó el requestId original", () => {
    const f = fixture();
    integrity(() =>
      decideAttemptStart(start(f, { requestId: id(6), openAttempts: [f] })),
    );
  });
});

describe("plan de expiración sin escrituras", () => {
  it.each([
    "CREATE",
    "CLOSED",
    "EXHAUSTED",
    "FUTURE",
    "UNSUPPORTED",
    "ARCHIVED",
  ])("precedencia %s", (scenario) => {
    const f = fixture();
    f.attempt.expiresAt = now;
    f.version.closesAt = now;
    const current = { ...f.version, id: id(30), number: 2, closesAt: after };
    f.context.assessment.publishedVersionId = current.id;
    if (scenario === "CLOSED") current.closesAt = now;
    if (scenario === "FUTURE") current.opensAt = new Date(now.getTime() + 1);
    if (scenario === "UNSUPPORTED") current.algorithm = "future-v2";
    if (scenario === "ARCHIVED") f.context.assessment.status = "ARCHIVED";
    const questions = f.questions.map((q) => ({ ...q, versionId: current.id }));
    const original = structuredClone(f);
    const result = decideAttemptStart(
      start(f, {
        openAttempts: [f],
        publishedVersion: current,
        questions,
        attemptsConsumed: scenario === "EXHAUSTED" ? 2 : 1,
      }),
    );
    expect(result).toMatchObject({
      expire: ["CREATE", "CLOSED", "EXHAUSTED"].includes(scenario)
        ? { id: id(5), expectedRevision: 1 }
        : null,
    });
    expect(result.kind === "REJECT" ? result.code : result.kind).toBe(
      {
        CREATE: "CREATE",
        CLOSED: "ASSESSMENT_CLOSED",
        EXHAUSTED: "ASSESSMENT_ATTEMPTS_EXHAUSTED",
        FUTURE: "ASSESSMENT_NOT_YET_OPEN",
        UNSUPPORTED: "ASSESSMENT_CONTENT_UNSUPPORTED",
        ARCHIVED: "ASSESSMENT_NOT_FOUND",
      }[scenario],
    );
    expect(f).toEqual(original);
  });
  it("no propone desbordar la revisión al expirar", () => {
    const f = fixture();
    f.attempt.expiresAt = now;
    f.version.closesAt = now;
    f.attempt.revision = 2147483647;
    integrity(() =>
      decideAttemptStart(start(f, { openAttempts: [f], attemptsConsumed: 1 })),
    );
  });
});

describe("soporte completo frente a corrupción", () => {
  it.each([
    "MATCHING",
    "WRITING",
    "SENTENCE_ORDERING",
    "IMAGE_RECOGNITION",
    "AUDIO_RECOGNITION",
  ])("%s no es resoluble y no consume una oportunidad", (type) => {
    const f = fixture();
    f.questions[0]!.type = type;
    expect(inspect(f).supported).toBe(false);
    expect(decideAttemptStart(start(f))).toEqual({
      kind: "REJECT",
      code: "ASSESSMENT_CONTENT_UNSUPPORTED",
      expire: null,
    });
  });
  it("una versión mixta es totalmente incompatible", () => {
    const f = fixture();
    f.questions.push({
      ...f.questions[0]!,
      id: id(40),
      position: 1,
      type: "WRITING",
      options: [],
    });
    expect(inspect(f).supported).toBe(false);
  });
  it.each(["media", "manifest", "algorithm"])(
    "señal %s impide inicio",
    (signal) => {
      const f = fixture();
      if (signal === "algorithm") f.version.algorithm = "official-v2";
      else {
        f.questions[0]!.mediaId = id(77);
        f.questions[0]!.hasMediaSnapshot = signal === "manifest";
      }
      expect(decideAttemptStart(start(f))).toMatchObject({
        code: "ASSESSMENT_CONTENT_UNSUPPORTED",
        expire: null,
      });
    },
  );
  it.each([
    { versionId: id(99) },
    { id: "INVALID" },
    { type: "UNKNOWN" },
    { position: -1 },
    { position: 1.5 },
    { position: 2147483648 },
    { prompt: " " },
    { prompt: "a".repeat(2001) },
    { prompt: "\u0000" },
    { prompt: "\uD800" },
    { pairCount: 1 },
    { hasMediaSnapshot: true },
    { pairCount: -1 },
  ])("pregunta corrupta no se disfraza de incompatibilidad %#", (patch) => {
    const f = fixture();
    Object.assign(f.questions[0]!, patch);
    integrity(() => inspect(f));
  });
  it.each([
    { id: id(9) },
    { questionId: id(99) },
    { position: 1 },
    { position: -1 },
    { label: " " },
    { label: "x".repeat(501) },
    { label: "\uDFFF" },
    { label: "Matyöx" },
  ])("opción corrupta %#", (patch) => {
    const f = fixture();
    Object.assign(f.questions[0]!.options[0]!, patch);
    integrity(() => inspect(f));
  });
  it.each([0, 1, 11])("rechaza %s opciones", (count) => {
    const f = fixture();
    f.questions[0]!.options = Array.from({ length: count }, (_, i) => ({
      id: id(100 + i),
      questionId: id(7),
      position: i,
      label: `Opción ${i}`,
    }));
    integrity(() => inspect(f));
  });
  it.each([0, 51])("rechaza %s preguntas", (count) => {
    const f = fixture();
    f.questions = Array.from({ length: count }, () => f.questions[0]!);
    integrity(() => inspect(f));
  });
  it("rechaza preguntas duplicadas", () => {
    const f = fixture();
    f.questions.push(structuredClone(f.questions[0]!));
    integrity(() => inspect(f));
  });
  it("no oculta corrupción de MC detrás de una modalidad incompatible", () => {
    const f = fixture();
    f.questions[0]!.options = [];
    f.questions.push({
      ...f.questions[0]!,
      id: id(40),
      position: 1,
      type: "WRITING",
    });
    integrity(() => inspect(f));
  });
});
