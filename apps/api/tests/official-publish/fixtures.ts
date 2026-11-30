import { randomUUID } from "node:crypto";

import { editDraftSchema } from "../../src/modules/assessments/assessment.draft-schema.js";

import type { Body } from "../official-draft/fixtures.js";

type Question = Body["questions"][number];

function question(
  position: number,
  prompt: string,
  correctLabel: string,
  incorrectLabel: string,
): Question {
  const id = randomUUID();
  const correctId = randomUUID();
  const incorrectId = randomUUID();

  return {
    id,
    type: "MULTIPLE_CHOICE",
    position,
    prompt,
    feedback: "Retroalimentación sintética C3.",
    weight: "1.0000",

    options: [
      {
        id: correctId,
        position: 0,
        label: correctLabel,
      },
      {
        id: incorrectId,
        position: 1,
        label: incorrectLabel,
      },
    ],

    rubric: {
      correctOptionKey: correctId,
    },
  };
}

export function draftBody(
  title: string,
  expectedRevision: number,
  questions: Question[],
): Body {
  return {
    title,
    instructions: "Evaluación sintética de publicación.",
    expectedRevision,

    passMark: "70.00",
    maxAttempts: 2,

    solutionPolicy: "NEVER",

    opensAt: null,
    closesAt: null,
    releaseAt: null,

    questions,
  };
}

export function makePublicationFixtures() {
  const v1 = [
    question(0, "Ficha técnica C3 V1 — Ä", "Ä", "A"),

    question(1, "Ficha técnica C3 V1 — tz’", "tz’", "tz"),
  ];

  const v2 = [
    question(0, "Ficha técnica C3 V2 — ch’", "ch’", "ch"),

    question(1, "Ficha técnica C3 V2 — q’", "q’", "q"),
  ];

  return {
    v1,
    v2,

    plannedContent: [...v1, ...v2].map((item) => ({
      questionId: item.id,
      optionIds: item.options.map((option) => option.id),
    })),
  };
}

export type PublicationFixtures = ReturnType<typeof makePublicationFixtures>;

export function validatePublicationFixtures(fixtures: PublicationFixtures) {
  const bodies = [
    draftBody("C3 — Empty", 1, []),

    draftBody("C3 — Version 1", 1, fixtures.v1),

    draftBody("C3 — Version 2", 1, fixtures.v2),
  ];

  for (const body of bodies) {
    if (!editDraftSchema.safeParse(body).success) {
      throw new Error("OFFICIAL_C3_INVALID_FIXTURE");
    }
  }

  const identifiers = [...fixtures.v1, ...fixtures.v2].flatMap((q) => [
    q.id,
    ...q.options.map((o) => o.id),
  ]);

  if (new Set(identifiers).size !== identifiers.length) {
    throw new Error("OFFICIAL_C3_DUPLICATE_FIXTURE_ID");
  }
}
