import { z } from "zod";
import { AppError } from "../../errors/app-error.js";
import type {
  AttemptConditionsDto, AttemptDetailDataDto, AttemptIdentityDto,
  ReplayAttemptDataDto, StartAttemptDataDto,
} from "./assessment.attempt-dto.js";
import {
  effectiveAttemptState, failAttemptIntegrity, inspectAttemptContent, isAttemptScopeVisible,
  parseAttemptContext, parseHistoricalAttempt,
} from "./assessment.attempt-policy.js";
import type { AttemptVersion, StoredAttempt } from "./assessment.attempt-policy.js";
import { orderAttemptOptions } from "./assessment.attempt-order.js";
import { attemptIdParamsSchema, storedMultipleChoiceResponseSchema } from "./assessment.attempt-schema.js";

export interface AttemptProjectionInput {
  context: unknown;
  attempt: unknown;
  version: unknown;
  questions?: unknown;
  responses?: unknown;
}

function conditions(version: AttemptVersion): AttemptConditionsDto {
  return {
    id: version.id, number: version.number, title: version.title,
    instructions: version.instructions, passMark: version.passMark,
    maxAttempts: version.maxAttempts, opensAt: version.opensAt?.toISOString() ?? null,
    closesAt: version.closesAt?.toISOString() ?? null,
    solutionPolicy: version.solutionPolicy, releaseAt: version.releaseAt?.toISOString() ?? null,
  };
}

// Explicit branches preserve the five D2.2 discriminants without type assertions
// or copying a private input object. GET/replay never update the stored state.
function identity(attempt: StoredAttempt, serverNow: Date, supported: boolean): AttemptIdentityDto {
  if (attempt.state === "SUBMITTED") return {
    id: attempt.id, assessmentId: attempt.assessmentId, versionId: attempt.versionId,
    number: attempt.number, revision: attempt.revision, startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    state: "SUBMITTED", effectiveState: "SUBMITTED", contentStatus: "CLOSED", canResume: false,
  };
  if (attempt.state === "EXPIRED") return {
    id: attempt.id, assessmentId: attempt.assessmentId, versionId: attempt.versionId,
    number: attempt.number, revision: attempt.revision, startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    state: "EXPIRED", effectiveState: "EXPIRED", contentStatus: "CLOSED", canResume: false,
  };
  if (effectiveAttemptState(attempt, serverNow) === "EXPIRED") return {
    id: attempt.id, assessmentId: attempt.assessmentId, versionId: attempt.versionId,
    number: attempt.number, revision: attempt.revision, startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    state: "OPEN", effectiveState: "EXPIRED", contentStatus: "CLOSED", canResume: false,
  };
  if (!supported) return {
    id: attempt.id, assessmentId: attempt.assessmentId, versionId: attempt.versionId,
    number: attempt.number, revision: attempt.revision, startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    state: "OPEN", effectiveState: "OPEN", contentStatus: "UNSUPPORTED", canResume: false,
  };
  return {
    id: attempt.id, assessmentId: attempt.assessmentId, versionId: attempt.versionId,
    number: attempt.number, revision: attempt.revision, startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
    state: "OPEN", effectiveState: "OPEN", contentStatus: "RESOLVABLE", canResume: true,
  };
}

function prepare(input: AttemptProjectionInput) {
  const context = parseAttemptContext(input.context);
  if (!isAttemptScopeVisible(context)) {
    throw new AppError(404, "ASSESSMENT_ATTEMPT_NOT_FOUND", "El intento no está disponible.");
  }
  const historical = parseHistoricalAttempt(context, input.attempt, input.version);
  const content = effectiveAttemptState(historical.attempt, context.serverNow) === "OPEN"
    ? inspectAttemptContent(historical.version, input.questions) : null;
  return {
    context, historical, content,
    attempt: identity(historical.attempt, context.serverNow, content?.supported ?? false),
    version: conditions(historical.version), serverNow: context.serverNow.toISOString(),
  };
}

const responseSchema = z.object({
  attemptId: attemptIdParamsSchema.shape.id,
  versionId: attemptIdParamsSchema.shape.id,
  questionId: attemptIdParamsSchema.shape.id,
  payload: storedMultipleChoiceResponseSchema,
});

export function projectAttemptDetail(input: AttemptProjectionInput): AttemptDetailDataDto {
  const result = prepare(input);
  const { attempt, version, serverNow, content } = result;
  if (attempt.contentStatus !== "RESOLVABLE") {
    return { attempt, version, serverNow, questions: null, responses: null };
  }
  if (!content || !content.supported) failAttemptIntegrity();
  const ordered = content.questions.slice().sort((a, b) => a.position - b.position ||
    Buffer.compare(Buffer.from(a.id.replaceAll("-", ""), "hex"), Buffer.from(b.id.replaceAll("-", ""), "hex")));
  const mappings = new Map(ordered.map((question) => [
    question.id, orderAttemptOptions(attempt.id, question.id, question.options),
  ]));
  const parsed = z.array(responseSchema).max(50).safeParse(input.responses);
  if (!parsed.success) failAttemptIntegrity();
  const answers = new Map<string, string>();
  for (const response of parsed.data) {
    if (response.attemptId !== attempt.id || response.versionId !== attempt.versionId || answers.has(response.questionId)) {
      failAttemptIntegrity();
    }
    const option = mappings.get(response.questionId)?.find((item) => item.optionId === response.payload.optionKey);
    if (!option) failAttemptIntegrity();
    answers.set(response.questionId, option.key);
  }
  const questions = ordered.map((question) => {
    const options = mappings.get(question.id);
    if (!options || question.type !== "MULTIPLE_CHOICE") failAttemptIntegrity();
    return {
      id: question.id, type: question.type, prompt: question.prompt,
      options: options.map((option) => ({ key: option.key, label: option.label })),
    };
  });
  const responses = ordered.flatMap((question) => {
    const key = answers.get(question.id);
    return key === undefined ? [] : [{ questionId: question.id, answer: { optionKey: key } }];
  });
  return { attempt, version, serverNow, questions, responses };
}

export function projectAttemptReplay(input: AttemptProjectionInput): ReplayAttemptDataDto {
  const { attempt, version, serverNow } = prepare(input);
  return { outcome: "REPLAYED", attempt, version, serverNow };
}

export function projectAttemptCreation(input: AttemptProjectionInput): StartAttemptDataDto {
  const result = prepare(input);
  const { attempt, version, serverNow } = result;
  // A post-INSERT clock can already reach the deadline. Still verify support,
  // even then: CREATED must never legitimize an incompatible new opportunity.
  if (attempt.state !== "OPEN" || attempt.contentStatus === "UNSUPPORTED" || attempt.revision !== 1 ||
      !inspectAttemptContent(result.historical.version, input.questions).supported) failAttemptIntegrity();
  return { outcome: "CREATED", attempt, version, serverNow };
}
