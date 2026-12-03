import { describe, expect, it } from "vitest";
import {
  attemptAssessmentParamsSchema,
  attemptIdParamsSchema,
  attemptQuerySchema,
  attemptReadBodySchema,
  startAttemptBodySchema,
  storedMultipleChoiceResponseSchema,
} from "../src/modules/assessments/assessment.attempt-schema.js";
import type {
  AttemptIdParams,
  StartAttemptInput,
} from "../src/modules/assessments/assessment.attempt-schema.js";

const uuid = "2d2d8c57-823a-46db-a23f-e087264a34c1";
const invalidUuids: [string, unknown][] = [
  ["ausente", undefined], ["null", null], ["vacío", ""],
  ["espacios", ` ${uuid} `], ["malformado", "not-a-uuid"],
  ["número", 12], ["booleano", true], ["array", [uuid]],
  ["objeto", { value: uuid }],
];
const invalidObjects: [string, unknown][] = [
  ["ausente", undefined], ["null", null], ["array vacío", []],
  ["array con objeto", [{ requestId: uuid }]], ["string", uuid],
  ["número", 1], ["booleano", false],
];

describe.each([
  ["evaluación POST", attemptAssessmentParamsSchema],
  ["intento GET", attemptIdParamsSchema],
] as const)("parámetros de %s", (_name, schema) => {
  it("acepta UUID canónico", () => {
    const result: AttemptIdParams = schema.parse({ id: uuid });
    expect(result).toEqual({ id: uuid });
  });
  it("canonicaliza mayúsculas sin mutar la entrada", () => {
    const input = Object.freeze({ id: uuid.toUpperCase() });
    expect(schema.parse(input)).toEqual({ id: uuid });
    expect(input.id).toBe(uuid.toUpperCase());
  });
  it.each(invalidUuids)("rechaza UUID %s", (_label, id) => {
    expect(schema.safeParse({ id }).success).toBe(false);
  });
  it.each(invalidObjects)("rechaza objeto %s", (_label, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
  it("rechaza parámetros extra en lugar de descartarlos", () => {
    const result = schema.safeParse({ id: uuid, userId: uuid });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
  });
});

describe("cuerpo de inicio", () => {
  it("acepta exclusivamente requestId y lo canonicaliza", () => {
    const result: StartAttemptInput = startAttemptBodySchema.parse({ requestId: uuid.toUpperCase() });
    expect(result).toEqual({ requestId: uuid });
  });
  it("exige requestId, sin generar valores por defecto", () => {
    expect(startAttemptBodySchema.safeParse({}).success).toBe(false);
  });
  it.each(invalidUuids)("rechaza requestId %s sin coerción", (_label, requestId) => {
    expect(startAttemptBodySchema.safeParse({ requestId }).success).toBe(false);
  });
  it.each(invalidObjects)("rechaza body %s", (_label, input) => {
    expect(startAttemptBodySchema.safeParse(input).success).toBe(false);
  });
  it.each([
    "userId", "enrollmentId", "courseId", "versionId", "actor", "state",
    "effectiveState", "revision", "number", "startedAt", "expiresAt",
    "serverNow", "score", "grade", "answers", "responses", "rubric",
    "mediaId", "questions", "assessmentId",
  ])("rechaza el campo impuesto %s", (field) => {
    const result = startAttemptBodySchema.safeParse({ requestId: uuid, [field]: uuid });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
  });
});

describe("query común y cuerpo GET", () => {
  it("admite únicamente query vacía", () => {
    expect(attemptQuerySchema.parse({})).toEqual({});
  });
  it.each(invalidObjects)("rechaza query %s", (_label, input) => {
    expect(attemptQuerySchema.safeParse(input).success).toBe(false);
  });
  it.each([
    ["page", "1"], ["userId", uuid], ["enrollmentId", uuid],
    ["versionId", uuid], ["status", "OPEN"], ["repetido", [uuid, uuid]],
  ])("rechaza query desconocida %s", (key, value) => {
    expect(attemptQuerySchema.safeParse({ [key as string]: value }).success).toBe(false);
  });
  it("admite GET sin body o con objeto vacío sin introducir contenido", () => {
    expect(attemptReadBodySchema.parse(undefined)).toBeUndefined();
    expect(attemptReadBodySchema.parse({})).toEqual({});
  });
  it.each(invalidObjects.filter(([label]) => label !== "ausente"))(
    "rechaza body GET %s", (_label, input) => {
      expect(attemptReadBodySchema.safeParse(input).success).toBe(false);
    },
  );
  it.each(["userId", "requestId", "answers"])("rechaza contenido GET %s", (field) => {
    expect(attemptReadBodySchema.safeParse({ [field]: uuid }).success).toBe(false);
  });
});

describe("payload histórico privado MC (no es un contrato HTTP de respuesta)", () => {
  it("acepta el UUID interno y canonicaliza mayúsculas", () => {
    expect(storedMultipleChoiceResponseSchema.parse({ optionKey: uuid.toUpperCase() }))
      .toEqual({ optionKey: uuid });
  });
  it("exige optionKey", () => {
    expect(storedMultipleChoiceResponseSchema.safeParse({}).success).toBe(false);
  });
  it.each(invalidUuids)("rechaza optionKey %s", (_label, optionKey) => {
    expect(storedMultipleChoiceResponseSchema.safeParse({ optionKey }).success).toBe(false);
  });
  it.each(invalidObjects)("rechaza payload %s", (_label, input) => {
    expect(storedMultipleChoiceResponseSchema.safeParse(input).success).toBe(false);
  });
  it.each(["c1", "c10"])("rechaza clave pública %s en el payload privado", (optionKey) => {
    expect(storedMultipleChoiceResponseSchema.safeParse({ optionKey }).success).toBe(false);
  });
  it.each(["correct", "rubric", "optionId", "questionId", "userId"])(
    "rechaza propiedad extra %s", (field) => {
      expect(storedMultipleChoiceResponseSchema.safeParse({ optionKey: uuid, [field]: uuid }).success).toBe(false);
    },
  );
});
