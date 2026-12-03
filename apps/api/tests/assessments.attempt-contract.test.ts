import { describe, expect, expectTypeOf, it } from "vitest";
import { ATTEMPT_ERROR_CODES } from "../src/modules/assessments/assessment.attempt-dto.js";
import type {
  AttemptConditionsDto, AttemptDetailDataDto, AttemptDetailResponseDto,
  AttemptEffectiveState, AttemptErrorCode, AttemptErrorDto, AttemptErrorResponseDto,
  AttemptIdentityDto, AttemptMetadataDto, AttemptPersistedState,
  CreatedAttemptIdentityDto, ElapsedAttemptIdentityDto, ExpiredAttemptIdentityDto,
  MultipleChoiceOptionDto, MultipleChoiceQuestionDto, OwnAssessmentResponseDto,
  OwnMultipleChoiceAnswerDto, ReplayAttemptResponseDto, ResolvableAttemptIdentityDto,
  StartAttemptDataDto, StartAttemptResponseDto, StartOrReplayAttemptResponseDto,
  SubmittedAttemptIdentityDto, UnsupportedAttemptIdentityDto,
} from "../src/modules/assessments/assessment.attempt-dto.js";
import type { AssessmentAttemptState, ActivityType } from "../src/generated/prisma/enums.js";
import type { StudentAssessmentVersionDto } from "../src/modules/assessments/assessment.student-dto.js";

// Solo ejemplos locales de contratos. No son fixtures PostgreSQL ni pruebas HTTP.
const serverNow = "2026-11-30T18:05:00.000Z";
const unicode = "ä, ë, ï, ö, ü, tz’, ch’, k’, q’, b’, t’";
const version: AttemptConditionsDto = {
  id: "44444444-4444-4444-8444-444444444444",
  number: 1,
  title: "Saludos básicos",
  instructions: unicode,
  passMark: "70.00",
  maxAttempts: 2,
  opensAt: null,
  closesAt: null,
  solutionPolicy: "NEVER",
  releaseAt: null,
};
const open: ResolvableAttemptIdentityDto = {
  id: "55555555-5555-4555-8555-555555555555",
  assessmentId: "33333333-3333-4333-8333-333333333333",
  versionId: version.id,
  number: 1,
  revision: 1,
  startedAt: "2026-11-30T18:00:00.000Z",
  expiresAt: null,
  state: "OPEN",
  effectiveState: "OPEN",
  contentStatus: "RESOLVABLE",
  canResume: true,
};
const unsupported: UnsupportedAttemptIdentityDto = {
  ...open, contentStatus: "UNSUPPORTED", canResume: false,
};
const elapsed: ElapsedAttemptIdentityDto = {
  ...open, expiresAt: serverNow, effectiveState: "EXPIRED",
  contentStatus: "CLOSED", canResume: false,
};
const submitted: SubmittedAttemptIdentityDto = {
  ...open, revision: 2, state: "SUBMITTED", effectiveState: "SUBMITTED",
  contentStatus: "CLOSED", canResume: false,
};
const expired: ExpiredAttemptIdentityDto = {
  ...elapsed, revision: 2, state: "EXPIRED",
};
const question: MultipleChoiceQuestionDto = {
  id: "66666666-6666-4666-8666-666666666666",
  type: "MULTIPLE_CHOICE",
  prompt: unicode,
  options: [{ key: "c1", label: "Ütz" }, { key: "c2", label: "Matyöx" }],
};
const ownResponse: OwnAssessmentResponseDto = {
  questionId: question.id, answer: { optionKey: "c2" },
};
const identities: AttemptIdentityDto[] = [open, unsupported, elapsed, submitted, expired];

// Estas comprobaciones las verifica tsc, no las ejecuta Vitest ni un endpoint.
function staticContracts() {
  expectTypeOf<AttemptPersistedState>().toEqualTypeOf<AssessmentAttemptState>();
  expectTypeOf<AttemptEffectiveState>().toEqualTypeOf<AssessmentAttemptState>();
  expectTypeOf<AttemptConditionsDto>().toEqualTypeOf<StudentAssessmentVersionDto>();
  expectTypeOf<MultipleChoiceQuestionDto["type"]>().toEqualTypeOf<Extract<ActivityType, "MULTIPLE_CHOICE">>();
  // @ts-expect-error OPEN resoluble exige canResume=true.
  const contradictory: AttemptIdentityDto = { ...open, canResume: false };
  // @ts-expect-error SUBMITTED no puede tener estado efectivo OPEN.
  const revived: AttemptIdentityDto = { ...submitted, effectiveState: "OPEN" };
  // @ts-expect-error CLOSED no es un estado persistido.
  const inventedState: AttemptPersistedState = "CLOSED";
  // @ts-expect-error UNSUPPORTED no es un estado efectivo.
  const inventedEffective: AttemptEffectiveState = "UNSUPPORTED";
  // @ts-expect-error Creación incompatible prohibida.
  const incompatibleCreation: CreatedAttemptIdentityDto = unsupported;
  // @ts-expect-error Un nuevo intento no está entregado.
  const submittedCreation: StartAttemptDataDto = { outcome: "CREATED", attempt: submitted, version, serverNow };
  // @ts-expect-error Un nuevo intento no tiene estado persistido EXPIRED.
  const expiredCreation: CreatedAttemptIdentityDto = expired;
  // @ts-expect-error No existe outcome RESUMED.
  const resumed: StartAttemptDataDto = { outcome: "RESUMED", attempt: open, version, serverNow };
  // @ts-expect-error Metadatos incompatibles no admiten contenido parcial.
  const partial: AttemptDetailDataDto = { attempt: unsupported, version, serverNow, questions: [question], responses: [] };
  // @ts-expect-error Intento entregado solo permite metadatos.
  const terminalContent: AttemptDetailDataDto = { attempt: submitted, version, serverNow, questions: [], responses: [] };
  // @ts-expect-error Un intento resoluble requiere arrays, no null.
  const missingContent: AttemptDetailDataDto = { attempt: open, version, serverNow, questions: null, responses: null };
  // @ts-expect-error No hay contenido de audio en D2.
  const audio: MultipleChoiceQuestionDto = { ...question, type: "AUDIO_RECOGNITION" };
  // @ts-expect-error No se permite la rúbrica en un literal público.
  const rubric: MultipleChoiceQuestionDto = { ...question, rubric: {} };
  // @ts-expect-error Sin posiciones internas de opciones.
  const option: MultipleChoiceOptionDto = { key: "c1", label: "Ütz", position: 0 };
  // @ts-expect-error Sin veredictos en una respuesta propia.
  const answer: OwnMultipleChoiceAnswerDto = { optionKey: "c1", correct: true };
  // @ts-expect-error Sin actores en respuestas propias.
  const actor: OwnAssessmentResponseDto = { ...ownResponse, userId: open.id };
  // @ts-expect-error El conflicto propio requiere la referencia segura.
  const missingReference: AttemptErrorDto = { code: "ATTEMPT_ALREADY_OPEN", message: "Existe un intento vigente." };
  // @ts-expect-error Una colisión no expone la referencia de la otra evaluación.
  const collision: AttemptErrorDto = { code: "ATTEMPT_REQUEST_CONFLICT", message: "Conflicto.", details: { attemptId: open.id } };
  // @ts-expect-error La referencia segura no admite userId.
  const foreignUser: AttemptErrorDto = { code: "ATTEMPT_ALREADY_OPEN", message: "Conflicto.", details: { attemptId: open.id, userId: open.id } };
  // @ts-expect-error No se introducen códigos paralelos.
  const inventedCode: AttemptErrorCode = "ATTEMPT_RESUMED";
  // @ts-expect-error Umbral público como cadena decimal, no Number.
  const numericMark: AttemptConditionsDto = { ...version, passMark: 70 };
  void [contradictory, revived, inventedState, inventedEffective, incompatibleCreation,
    submittedCreation, expiredCreation, resumed, partial, terminalContent, missingContent,
    audio, rubric, option, answer, actor, missingReference, collision, foreignUser,
    inventedCode, numericMark];
}
void staticContracts;

describe("ejemplos de contratos D2.1; no prueban proyección ni persistencia", () => {
  it.each([open, elapsed])("creación CREATED con estado efectivo $effectiveState", (attempt) => {
    const response: StartAttemptResponseDto = {
      success: true, data: { outcome: "CREATED", attempt, version, serverNow },
    };
    expect(response.data.attempt.state).toBe("OPEN");
    expect(response.data.attempt.contentStatus).not.toBe("UNSUPPORTED");
    expect(response.data.attempt.versionId).toBe(response.data.version.id);
  });
  it.each(identities)("replay $state/$contentStatus conserva identidad", (attempt) => {
    const response: ReplayAttemptResponseDto = {
      success: true, data: { outcome: "REPLAYED", attempt, version, serverNow },
    };
    const envelope: StartOrReplayAttemptResponseDto = response;
    expect(envelope.data.attempt.id).toBe(open.id);
    expect(envelope.data.attempt.versionId).toBe(version.id);
    expect(envelope.data.outcome).toBe("REPLAYED");
  });
  it("consulta resoluble con pregunta y respuesta propia explícitas", () => {
    const response: AttemptDetailResponseDto = {
      success: true,
      data: { attempt: open, version, serverNow, questions: [question], responses: [ownResponse] },
    };
    expect(Object.keys(response).sort()).toEqual(["data", "success"]);
    expect(Object.keys(question).sort()).toEqual(["id", "options", "prompt", "type"]);
    for (const option of question.options) {
      expect(Object.keys(option).sort()).toEqual(["key", "label"]);
      expect(option.key).toMatch(/^c(?:[1-9]|10)$/);
    }
    expect(Object.keys(ownResponse).sort()).toEqual(["answer", "questionId"]);
    expect(Object.keys(ownResponse.answer)).toEqual(["optionKey"]);
    expect(question.options.some((option) => option.key === ownResponse.answer.optionKey)).toBe(true);
  });
  it("ausencia de respuesta se representa con array vacío, sin selección predeterminada", () => {
    const detail: AttemptDetailDataDto = {
      attempt: open, version, serverNow, questions: [question], responses: [],
    };
    expect(detail.responses).toEqual([]);
  });
  it.each([unsupported, elapsed, submitted, expired])(
    "metadatos $state/$contentStatus no contienen preguntas ni respuestas", (attempt) => {
      const detail: AttemptMetadataDto = { attempt, version, serverNow, questions: null, responses: null };
      expect(detail.attempt.canResume).toBe(false);
      expect(JSON.parse(JSON.stringify(detail))).toMatchObject({ questions: null, responses: null });
    },
  );
  it("representa OPEN sin vencimiento y con vencimiento futuro", () => {
    const future: ResolvableAttemptIdentityDto = { ...open, expiresAt: "2026-11-30T19:00:00.000Z" };
    expect(open.expiresAt).toBeNull();
    expect(future.expiresAt).toBe("2026-11-30T19:00:00.000Z");
    expect(future.canResume).toBe(true);
  });
  it("representa vencimiento efectivo sin fingir una transición persistida", () => {
    expect(elapsed).toMatchObject({ state: "OPEN", effectiveState: "EXPIRED", revision: 1 });
    expect(expired).toMatchObject({ state: "EXPIRED", effectiveState: "EXPIRED", revision: 2 });
  });
  it("serializa Unicode, decimales y fechas sin transformar los ejemplos", () => {
    const serialized = JSON.parse(JSON.stringify({ version, question, attempt: open, serverNow }));
    expect(serialized.version.instructions).toBe(unicode);
    expect(serialized.question.prompt).toBe(unicode);
    expect(serialized.question.options.map((option: MultipleChoiceOptionDto) => option.label)).toEqual(["Ütz", "Matyöx"]);
    expect(serialized.version.passMark).toBe("70.00");
    expect(serialized.serverNow).toBe(serverNow);
    expect(serialized.attempt.startedAt).toBe("2026-11-30T18:00:00.000Z");
    expect(serialized.attempt.expiresAt).toBeNull();
  });
  it("no reimpone valores del piloto a condiciones históricas", () => {
    const historical: AttemptConditionsDto = {
      ...version, number: 2, maxAttempts: 3, solutionPolicy: "AFTER_RELEASE",
      closesAt: serverNow, releaseAt: "2026-12-01T00:00:00.000Z",
    };
    expect(historical.maxAttempts).toBe(3);
    expect(historical.releaseAt).toBe("2026-12-01T00:00:00.000Z");
  });
});

describe("catálogo y ejemplos seguros de errores", () => {
  it("conserva los 18 códigos de D2.1 sin duplicados", () => {
    expect(ATTEMPT_ERROR_CODES).toEqual([
      "VALIDATION_ERROR", "AUTHENTICATION_REQUIRED", "INVALID_SESSION",
      "CSRF_ORIGIN_DENIED", "INSUFFICIENT_PERMISSIONS", "ASSESSMENT_NOT_FOUND",
      "ASSESSMENT_ATTEMPT_NOT_FOUND", "ATTEMPT_REQUEST_CONFLICT", "ATTEMPT_ALREADY_OPEN",
      "ASSESSMENT_NOT_YET_OPEN", "ASSESSMENT_CLOSED", "ASSESSMENT_ATTEMPTS_EXHAUSTED",
      "ASSESSMENT_CONTENT_UNSUPPORTED", "ATTEMPT_START_CONFLICT",
      "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED", "ASSESSMENT_ATTEMPT_START_FAILED",
      "ASSESSMENT_ATTEMPT_READ_FAILED", "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
    ]);
    expect(new Set(ATTEMPT_ERROR_CODES).size).toBe(18);
  });
  it("conflicto propio solo incluye attemptId para el futuro GET", () => {
    const envelope: AttemptErrorResponseDto = {
      success: false,
      error: { code: "ATTEMPT_ALREADY_OPEN", message: "Ya existe un intento vigente.", details: { attemptId: open.id } },
    };
    expect(Object.keys(envelope.error.details ?? {})).toEqual(["attemptId"]);
    expect(envelope.success).toBe(false);
  });
  it("validación usa field/message como el middleware existente", () => {
    const error: AttemptErrorDto = {
      code: "VALIDATION_ERROR", message: "Los datos enviados no son válidos.",
      details: [{ field: "requestId", message: "UUID inválido." }],
    };
    expect(error.details).toEqual([{ field: "requestId", message: "UUID inválido." }]);
  });
  it.each(ATTEMPT_ERROR_CODES.filter((code) => code !== "VALIDATION_ERROR" && code !== "ATTEMPT_ALREADY_OPEN"))(
    "%s no requiere ni incluye detalles privados en el ejemplo", (code) => {
      const error: AttemptErrorDto = { code, message: "No fue posible completar la solicitud." };
      expect(Object.keys(JSON.parse(JSON.stringify(error))).sort()).toEqual(["code", "message"]);
    },
  );
});
