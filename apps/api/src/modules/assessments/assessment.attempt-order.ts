import { createHash } from "node:crypto";
import {
  canonicalAttemptUuid,
  failAttemptIntegrity,
  validateAttemptText,
} from "./assessment.attempt-policy.js";

// Internal module API, never a DTO. Frozen normative algorithm D2.1.2.
export function choiceOrderDigest(
  attemptId: string,
  questionId: string,
  optionId: string,
): Buffer {
  const attempt = canonicalAttemptUuid(attemptId);
  const question = canonicalAttemptUuid(questionId);
  const option = canonicalAttemptUuid(optionId);
  return createHash("sha256")
    .update(`official-choice-order-v1:${attempt}:${question}:${option}`, "utf8")
    .digest();
}

interface RankedChoice {
  readonly digest: Buffer;
  readonly optionId: string;
}

// Production comparator, exported for isolated verification of the tie rule.
// No injectable digest, randomness or testing switch in the ordering function.
export function compareRankedChoices(a: RankedChoice, b: RankedChoice): number {
  const aId = canonicalAttemptUuid(a.optionId);
  const bId = canonicalAttemptUuid(b.optionId);
  if (
    !Buffer.isBuffer(a.digest) ||
    !Buffer.isBuffer(b.digest) ||
    a.digest.length !== 32 ||
    b.digest.length !== 32
  ) {
    failAttemptIntegrity();
  }
  return (
    Buffer.compare(a.digest, b.digest) ||
    Buffer.compare(
      Buffer.from(aId.replaceAll("-", ""), "hex"),
      Buffer.from(bId.replaceAll("-", ""), "hex"),
    )
  );
}

export interface OrderedAttemptOption {
  optionId: string; // Internal mapping: projection must not serialize this row.
  key: string;
  label: string;
}

export function orderAttemptOptions(
  attemptId: string,
  questionId: string,
  options: readonly { readonly id: string; readonly label: string }[],
): OrderedAttemptOption[] {
  canonicalAttemptUuid(attemptId);
  canonicalAttemptUuid(questionId);
  if (!Array.isArray(options) || options.length < 2 || options.length > 10)
    failAttemptIntegrity();
  const ids = new Set<string>();
  const ranked = options.map((option) => {
    if (!option || typeof option !== "object") failAttemptIntegrity();
    const optionId = canonicalAttemptUuid(option.id);
    if (ids.has(optionId)) failAttemptIntegrity();
    ids.add(optionId);
    return {
      optionId,
      label: validateAttemptText(option.label, 500),
      digest: choiceOrderDigest(attemptId, questionId, optionId),
    };
  });
  ranked.sort(compareRankedChoices);
  return ranked.map((option, index) => ({
    optionId: option.optionId,
    key: `c${index + 1}`,
    label: option.label,
  }));
}
