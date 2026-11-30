import { randomUUID } from "node:crypto";

import { AppError } from "../../errors/app-error.js";

import {
  validateStoredPublication,
  type PublicationCandidate,
  type PublicationVersion,
  type PublicationIntegrity,
} from "./assessment.publish-validation.js";

export function clonePublishedVersion(
  candidate: PublicationCandidate,
  source: PublicationVersion,
  integrity: PublicationIntegrity,
) {
  function invalidSource(): never {
    throw new AppError(
      409,
      "ASSESSMENT_VERSION_SOURCE_INVALID",
      "La versión publicada no puede utilizarse como origen.",
    );
  }

  // 1. Validate the source state.

  if (
    candidate.status !== "PUBLISHED" ||
    candidate.drafts.length !== 0 ||
    !(source.sealedAt instanceof Date) ||
    !Number.isFinite(source.sealedAt.getTime())
  ) {
    invalidSource();
  }

  // 2. Validate the projected academic definition.

  const projectedDraft: PublicationVersion = {
    ...source,

    sealedAt: null,
    attemptCount: 0,
  };

  const validation = validateStoredPublication(
    {
      ...candidate,

      drafts: [projectedDraft],
    },
    integrity,
  );

  if (!validation.valid) {
    invalidSource();
  }

  // 3. Narrow the supported solution policy.

  const solutionPolicy = source.solutionPolicy;

  if (solutionPolicy !== "NEVER" && solutionPolicy !== "AFTER_RELEASE") {
    invalidSource();
  }

  // 4. Reserve original identifiers.

  const identifiers = new Set<string>([
    source.id,

    ...source.questions.flatMap((question) => [
      question.id,

      ...question.options.map((option) => option.id),
    ]),
  ]);

  function newIdentifier(): string {
    const id = randomUUID();

    if (identifiers.has(id)) {
      throw new AppError(
        409,
        "ASSESSMENT_VERSION_IDENTIFIER_CONFLICT",
        "No fue posible generar un identificador independiente.",
      );
    }

    identifiers.add(id);

    return id;
  }

  // 5. Generate the new version identifier.

  const versionId = newIdentifier();

  // 6. Clone questions and remap their options.

  const questions = source.questions.map((question) => {
    const questionId = newIdentifier();

    const optionIdMap = new Map<string, string>();

    const options = question.options.map((option) => {
      const optionId = newIdentifier();

      optionIdMap.set(option.id, optionId);

      return {
        id: optionId,
        position: option.position,
        label: option.label,
      };
    });

    const rubric = question.rubric as {
      correctOptionKey: string;
    };

    const correctOptionKey = optionIdMap.get(rubric.correctOptionKey);

    if (!correctOptionKey) {
      invalidSource();
    }

    return {
      id: questionId,

      type: "MULTIPLE_CHOICE" as const,

      position: question.position,

      prompt: question.prompt,

      feedback: question.feedback,

      weight: question.weight,

      rubric: {
        correctOptionKey,
      },

      mediaId: null,

      mediaSnapshot: null,

      pairCount: 0,

      options,
    };
  });

  // 7. Return an independent draft definition.

  return {
    id: versionId,
    title: source.title,
    instructions: source.instructions,
    passMark: source.passMark,
    maxAttempts: source.maxAttempts,
    algorithm: source.algorithm,
    solutionPolicy: solutionPolicy as "NEVER" | "AFTER_RELEASE",
    opensAt: source.opensAt ? new Date(source.opensAt.getTime()) : null,
    closesAt: source.closesAt ? new Date(source.closesAt.getTime()) : null,
    releaseAt: source.releaseAt ? new Date(source.releaseAt.getTime()) : null,
    sealedAt: null,
    attemptCount: 0,
    questions,
  };
}

export type ClonedAssessmentVersion = ReturnType<typeof clonePublishedVersion>;
