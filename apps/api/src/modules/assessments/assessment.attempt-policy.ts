import { z } from "zod";
import {
  ActivityType,
  AssessmentAttemptState,
  AssessmentRetention,
  AssessmentScope,
  AssessmentSolutionPolicy,
  AssessmentStatus,
} from "../../generated/prisma/enums.js";
import { AppError } from "../../errors/app-error.js";
import type {
  AttemptErrorCode,
  AttemptEffectiveState,
} from "./assessment.attempt-dto.js";
import { attemptIdParamsSchema } from "./assessment.attempt-schema.js";
import { evaluateAssessmentAvailability } from "./assessment.student-availability.js";

// Internal snapshots, not HTTP inputs or public DTOs. Unknown/private properties
// are never copied to outputs. Repositories must authorize account/enrollment and
// published hierarchy before supplying this scope; this module does no I/O.
const uuid = attemptIdParamsSchema.shape.id;
const positiveInt = z.number().int().min(1).max(2147483647);
const position = z.number().int().min(0).max(2147483647);
const text = (max: number, required = false) =>
  z
    .string()
    .max(max)
    // eslint-disable-next-line no-control-regex -- La detección de caracteres de control es intencional para validar el contenido oficial.
    .refine((value) => !/[\u0000\uD800-\uDFFF]/u.test(value))
    .refine((value) => !required || value.trim().length > 0);
const date = z.date();

export function failAttemptIntegrity(): never {
  const code: AttemptErrorCode = "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED";
  throw new AppError(
    500,
    code,
    "No fue posible verificar la integridad del intento.",
  );
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) failAttemptIntegrity();
  return result.data;
}

export function canonicalAttemptUuid(input: unknown): string {
  return parse(uuid, input);
}

export function validateAttemptText(
  input: unknown,
  max: number,
  required = true,
): string {
  return parse(text(max, required), input);
}

const contextSchema = z.object({
  assessment: z.object({
    id: uuid,
    courseId: uuid,
    scope: z.enum(AssessmentScope),
    retention: z.enum(AssessmentRetention),
    status: z.enum(AssessmentStatus),
    publishedVersionId: uuid.nullable(),
  }),
  enrollment: z.object({ id: uuid, courseId: uuid }),
  serverNow: date,
});
export type AttemptContext = z.infer<typeof contextSchema>;

export function parseAttemptContext(input: unknown): AttemptContext {
  const value = parse(contextSchema, input);
  if (
    value.enrollment.courseId !== value.assessment.courseId ||
    (value.assessment.status === "DRAFT") !==
      (value.assessment.publishedVersionId === null)
  ) {
    failAttemptIntegrity();
  }
  return value;
}

export function isAttemptScopeVisible(context: AttemptContext): boolean {
  return (
    context.assessment.status !== "DRAFT" &&
    context.assessment.scope === "UNIT" &&
    context.assessment.retention === "HIGHEST"
  );
}

const versionSchema = z.object({
  id: uuid,
  assessmentId: uuid,
  number: positiveInt,
  title: text(200, true),
  instructions: text(5000),
  // Decimal(5,2), without rounding or restoring pilot defaults on historical rows.
  passMark: z
    .string()
    .regex(/^(?:(?:0|[1-9]\d?)(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/)
    .transform((value) => {
      const [whole, fraction = ""] = value.split(".");
      return `${whole}.${fraction.padEnd(2, "0")}`;
    }),
  maxAttempts: positiveInt,
  algorithm: text(64, true),
  sealedAt: date,
  opensAt: date.nullable(),
  closesAt: date.nullable(),
  solutionPolicy: z.enum(AssessmentSolutionPolicy),
  releaseAt: date.nullable(),
});
export type AttemptVersion = z.infer<typeof versionSchema>;

export function parseAttemptVersion(
  input: unknown,
  assessmentId: string,
): AttemptVersion {
  const value = parse(versionSchema, input);
  if (
    value.assessmentId !== canonicalAttemptUuid(assessmentId) ||
    (value.opensAt !== null &&
      value.closesAt !== null &&
      value.opensAt >= value.closesAt) ||
    (value.solutionPolicy === "NEVER" && value.releaseAt !== null) ||
    (value.solutionPolicy === "AFTER_RELEASE" &&
      (value.releaseAt === null ||
        value.closesAt === null ||
        value.releaseAt < value.closesAt))
  ) {
    failAttemptIntegrity();
  }
  return value;
}

const attemptSchema = z.object({
  id: uuid,
  assessmentId: uuid,
  courseId: uuid,
  enrollmentId: uuid,
  versionId: uuid,
  requestId: uuid,
  number: positiveInt,
  revision: positiveInt,
  state: z.enum(AssessmentAttemptState),
  startedAt: date,
  expiresAt: date.nullable(),
});
export type StoredAttempt = z.infer<typeof attemptSchema>;

export function parseStoredAttempt(
  input: unknown,
  serverNow: Date,
): StoredAttempt {
  const value = parse(attemptSchema, input);
  const now = parse(date, serverNow);
  if (
    value.startedAt > now ||
    (value.expiresAt !== null && value.expiresAt <= value.startedAt) ||
    (value.state !== "OPEN" && value.revision < 2) ||
    (value.state === "EXPIRED" &&
      (value.expiresAt === null || value.expiresAt > now))
  ) {
    failAttemptIntegrity();
  }
  return value;
}

export function effectiveAttemptState(
  input: unknown,
  serverNow: Date,
): AttemptEffectiveState {
  const attempt = parseStoredAttempt(input, serverNow);
  return attempt.state === "OPEN" &&
    attempt.expiresAt !== null &&
    attempt.expiresAt <= serverNow
    ? "EXPIRED"
    : attempt.state;
}

export function parseHistoricalAttempt(
  context: AttemptContext,
  raw: unknown,
  rawVersion: unknown,
) {
  const attempt = parseStoredAttempt(raw, context.serverNow);
  const version = parseAttemptVersion(rawVersion, context.assessment.id);
  if (
    attempt.assessmentId !== context.assessment.id ||
    attempt.courseId !== context.assessment.courseId ||
    attempt.enrollmentId !== context.enrollment.id ||
    attempt.versionId !== version.id ||
    version.sealedAt > attempt.startedAt ||
    (version.opensAt !== null && attempt.startedAt < version.opensAt) ||
    attempt.expiresAt?.getTime() !== version.closesAt?.getTime()
  )
    failAttemptIntegrity();
  return { attempt, version };
}

const optionSchema = z.object({
  id: uuid,
  questionId: uuid,
  position,
  label: z.string(),
});
const questionSchema = z.object({
  id: uuid,
  versionId: uuid,
  type: z.enum(ActivityType),
  position,
  prompt: z.string(),
  mediaId: uuid.nullable(),
  hasMediaSnapshot: z.boolean(),
  pairCount: position,
  options: z.array(optionSchema),
});
export type AttemptQuestion = z.infer<typeof questionSchema>;
export type AttemptContent = {
  supported: boolean;
  questions: AttemptQuestion[];
};

// Uses only support signals; never reads rubric, feedback, weight or media JSON.
// Validate all common references, including mixed versions, before declaring them
// unsupported. Payloads of unsupported modalities are deliberately not interpreted.
export function inspectAttemptContent(
  version: AttemptVersion,
  input: unknown,
): AttemptContent {
  const questions = parse(z.array(questionSchema).min(1).max(50), input);
  const ids = new Set<string>();
  const positions = new Set<number>();
  let supported = version.algorithm === "official-v1";
  for (const question of questions) {
    if (
      question.versionId !== version.id ||
      ids.has(question.id) ||
      positions.has(question.position) ||
      (question.hasMediaSnapshot && question.mediaId === null)
    )
      failAttemptIntegrity();
    ids.add(question.id);
    positions.add(question.position);
    const optionPositions = new Set<number>();
    const labels = new Set<string>();
    for (const option of question.options) {
      if (
        ids.has(option.id) ||
        option.questionId !== question.id ||
        optionPositions.has(option.position)
      ) {
        failAttemptIntegrity();
      }
      ids.add(option.id);
      optionPositions.add(option.position);
      if (question.type === "MULTIPLE_CHOICE") {
        validateAttemptText(option.label, 500);
        // C2 compares NFC/trim for duplicate detection; output keeps original bytes.
        const comparable = option.label.normalize("NFC").trim();
        if (labels.has(comparable)) failAttemptIntegrity();
        labels.add(comparable);
      }
    }
    if (question.type === "MULTIPLE_CHOICE") {
      validateAttemptText(question.prompt, 2000);
      if (
        question.options.length < 2 ||
        question.options.length > 10 ||
        question.pairCount !== 0
      ) {
        failAttemptIntegrity();
      }
    }
    if (
      question.type !== "MULTIPLE_CHOICE" ||
      question.mediaId !== null ||
      question.hasMediaSnapshot
    ) {
      supported = false;
    }
  }
  return { supported, questions };
}

export interface HistoricalAttemptInput {
  attempt: unknown;
  version: unknown;
  questions?: unknown;
}
export interface AttemptStartInput {
  context: unknown;
  requestId: unknown;
  replay: HistoricalAttemptInput | null;
  openAttempts: readonly HistoricalAttemptInput[];
  publishedVersion: unknown;
  questions: unknown;
  attemptsConsumed: number;
}
export interface AttemptExpirationPlan {
  id: string;
  expectedRevision: number;
}
type StartRejection = Extract<
  AttemptErrorCode,
  | "ASSESSMENT_NOT_FOUND"
  | "ATTEMPT_REQUEST_CONFLICT"
  | "ATTEMPT_ALREADY_OPEN"
  | "ASSESSMENT_NOT_YET_OPEN"
  | "ASSESSMENT_CLOSED"
  | "ASSESSMENT_ATTEMPTS_EXHAUSTED"
  | "ASSESSMENT_CONTENT_UNSUPPORTED"
>;
export type AttemptStartDecision =
  | { kind: "REPLAY"; attemptId: string }
  | {
      kind: "CREATE";
      versionId: string;
      number: number;
      expire: AttemptExpirationPlan | null;
    }
  | {
      kind: "REJECT";
      code: StartRejection;
      expire: AttemptExpirationPlan | null;
      attemptId?: string;
    };

// No state mutation, UUID generation or clock reads. expire is an internal plan,
// not proof of an UPDATE/commit. Only D2.4 may execute it under the official locks.
export function decideAttemptStart(
  input: AttemptStartInput,
): AttemptStartDecision {
  const context = parseAttemptContext(input.context);
  const requestId = canonicalAttemptUuid(input.requestId);
  const reject = (
    code: StartRejection,
    expire: AttemptExpirationPlan | null = null,
  ): AttemptStartDecision => ({ kind: "REJECT", code, expire });
  if (!isAttemptScopeVisible(context)) return reject("ASSESSMENT_NOT_FOUND");
  if (input.replay !== null) {
    const row = parseStoredAttempt(input.replay.attempt, context.serverNow);
    if (
      row.enrollmentId !== context.enrollment.id ||
      row.courseId !== context.enrollment.courseId ||
      row.requestId !== requestId
    )
      failAttemptIntegrity();
    if (row.assessmentId !== context.assessment.id)
      return reject("ATTEMPT_REQUEST_CONFLICT");
    const historical = parseHistoricalAttempt(
      context,
      row,
      input.replay.version,
    );
    if (effectiveAttemptState(row, context.serverNow) === "OPEN") {
      inspectAttemptContent(historical.version, input.replay.questions);
    }
    return { kind: "REPLAY", attemptId: row.id };
  }
  if (!Array.isArray(input.openAttempts) || input.openAttempts.length > 1)
    failAttemptIntegrity();
  const openInput = input.openAttempts[0];
  const open = openInput
    ? parseHistoricalAttempt(context, openInput.attempt, openInput.version)
        .attempt
    : null;
  if (open && (open.state !== "OPEN" || open.requestId === requestId))
    failAttemptIntegrity();
  if (open && effectiveAttemptState(open, context.serverNow) === "OPEN") {
    return {
      kind: "REJECT",
      code: "ATTEMPT_ALREADY_OPEN",
      expire: null,
      attemptId: open.id,
    };
  }
  if (context.assessment.status !== "PUBLISHED")
    return reject("ASSESSMENT_NOT_FOUND");
  const version = parseAttemptVersion(
    input.publishedVersion,
    context.assessment.id,
  );
  if (
    version.id !== context.assessment.publishedVersionId ||
    version.sealedAt > context.serverNow
  ) {
    failAttemptIntegrity();
  }
  if (!inspectAttemptContent(version, input.questions).supported)
    return reject("ASSESSMENT_CONTENT_UNSUPPORTED");
  const consumed = parse(
    z.number().int().min(0).max(2147483647),
    input.attemptsConsumed,
  );
  if (open && (consumed < 1 || open.number > consumed)) failAttemptIntegrity();
  const availability = evaluateAssessmentAvailability({
    status: "PUBLISHED",
    publishedVersion: version,
    attemptsConsumed: consumed,
    openAttempt: null,
    serverNow: context.serverNow,
  });
  if (!availability) failAttemptIntegrity();
  if (availability.availability === "NOT_YET_OPEN")
    return reject("ASSESSMENT_NOT_YET_OPEN");
  if (open && open.revision === 2147483647) failAttemptIntegrity();
  const expire = open ? { id: open.id, expectedRevision: open.revision } : null;
  if (availability.availability === "CLOSED")
    return reject("ASSESSMENT_CLOSED", expire);
  if (availability.availability === "ATTEMPTS_EXHAUSTED")
    return reject("ASSESSMENT_ATTEMPTS_EXHAUSTED", expire);
  if (availability.availability !== "AVAILABLE" || consumed === 2147483647)
    failAttemptIntegrity();
  return {
    kind: "CREATE",
    versionId: version.id,
    number: consumed + 1,
    expire,
  };
}
