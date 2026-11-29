import { describe, expect, it } from "vitest";

import {
  validatePublication,
  validatePublicationContent,
  validateStoredPublication,
  type PublicationCandidate,
  type PublicationIssueCode,
} from "../src/modules/assessments/assessment.publish-validation.js";

function uuid(value: number): string {
  return `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

function validCandidate(): PublicationCandidate {
  return {
    id: uuid(1),
    courseId: uuid(2),
    levelId: uuid(3),
    unitId: uuid(4),

    scope: "UNIT",
    status: "DRAFT",
    retention: "HIGHEST",
    revision: 1,

    drafts: [
      {
        id: uuid(5),
        sealedAt: null,
        algorithm: "official-v1",

        title: "Saludos en Kaqchikel",
        instructions: "Selecciona la respuesta correcta.",

        passMark: "70.00",
        maxAttempts: 2,

        opensAt: null,
        closesAt: null,
        releaseAt: null,
        solutionPolicy: "NEVER",

        attemptCount: 0,

        questions: [
          {
            id: uuid(6),
            type: "MULTIPLE_CHOICE",
            position: 0,
            prompt: "¿Qué significa Matyox?",
            feedback: "Matyox significa gracias.",
            weight: "1.0000",

            mediaId: null,
            mediaSnapshot: null,
            pairCount: 0,

            options: [
              {
                id: uuid(7),
                position: 0,
                label: "Gracias",
              },
              {
                id: uuid(8),
                position: 1,
                label: "Buenos días",
              },
            ],

            rubric: {
              correctOptionKey: uuid(7),
            },
          },
        ],
      },
    ],
  };
}

function draft(candidate: PublicationCandidate) {
  return candidate.drafts[0]!;
}

function question(candidate: PublicationCandidate) {
  return draft(candidate).questions[0]!;
}

function expectIssue(
  candidate: PublicationCandidate,
  code: PublicationIssueCode,
  path: string,
): void {
  const result = validatePublication(candidate);

  expect(result.valid).toBe(false);

  expect(result.issues).toContainEqual(
    expect.objectContaining({
      code,
      path,
    }),
  );
}

describe("official assessment publication: valid candidates", () => {
  it("accepts a complete academic draft", () => {
    expect(validatePublication(validCandidate())).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("accepts complete academic content independently", () => {
    const candidate = validCandidate();

    expect(validatePublicationContent(draft(candidate))).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("accepts a new draft of a published assessment", () => {
    const candidate = validCandidate();

    candidate.status = "PUBLISHED";

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("accepts empty instructions and feedback", () => {
    const candidate = validCandidate();

    draft(candidate).instructions = "";
    question(candidate).feedback = "";

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("accepts non-consecutive positions", () => {
    const candidate = validCandidate();

    question(candidate).position = 10;
    question(candidate).options[0]!.position = 5;
    question(candidate).options[1]!.position = 20;

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("accepts the highest publishable revision", () => {
    const candidate = validCandidate();

    candidate.revision = 2147483646;

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("does not modify the supplied candidate", () => {
    const candidate = validCandidate();
    const before = structuredClone(candidate);

    validatePublication(candidate);

    expect(candidate).toEqual(before);
  });
});

describe("official assessment publication: academic content", () => {
  it("rejects an empty title", () => {
    const candidate = validCandidate();

    draft(candidate).title = "   ";

    expectIssue(candidate, "TITLE_REQUIRED", "title");
  });

  it("rejects an empty assessment", () => {
    const candidate = validCandidate();

    draft(candidate).questions = [];

    expectIssue(candidate, "QUESTION_COUNT_INVALID", "questions");
  });

  it("rejects unsupported question types", () => {
    const candidate = validCandidate();

    question(candidate).type = "MATCHING";

    expectIssue(candidate, "QUESTION_TYPE_UNSUPPORTED", "questions[0].type");
  });

  it("rejects an empty question prompt", () => {
    const candidate = validCandidate();

    question(candidate).prompt = "   ";

    expectIssue(candidate, "QUESTION_PROMPT_REQUIRED", "questions[0].prompt");
  });

  it.each([0, 1])("rejects a question with %s options", (count) => {
    const candidate = validCandidate();

    question(candidate).options = question(candidate).options.slice(0, count);

    expectIssue(candidate, "OPTION_COUNT_INVALID", "questions[0].options");
  });

  it("rejects an empty option label", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.label = "  ";

    expectIssue(
      candidate,
      "OPTION_LABEL_REQUIRED",
      "questions[0].options[1].label",
    );
  });

  it("rejects duplicate option labels", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.label = "Gracias";

    expectIssue(
      candidate,
      "OPTION_LABEL_DUPLICATE",
      "questions[0].options[1].label",
    );
  });

  it("returns multiple academic issues together", () => {
    const candidate = validCandidate();

    draft(candidate).title = "";
    question(candidate).prompt = "";
    question(candidate).weight = "0";
    question(candidate).rubric = {};

    const result = validatePublication(candidate);

    expect(result.valid).toBe(false);

    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "TITLE_REQUIRED",
        "QUESTION_PROMPT_REQUIRED",
        "QUESTION_WEIGHT_INVALID",
        "CORRECT_OPTION_REQUIRED",
      ]),
    );

    expect(result.issues).toHaveLength(4);
  });
});

describe("official assessment publication: Unicode", () => {
  it("accepts Kaqchikel diacritics and apostrophes", () => {
    const candidate = validCandidate();

    draft(candidate).title = "Kaqchikel — ä ë ï ö ü";

    question(candidate).prompt = "Tz’ij, ch’ab’äl, q’ij y k’aslemal";

    question(candidate).options[0]!.label = "Q’ij";
    question(candidate).options[1]!.label = "Q'aq'";

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("detects canonically equivalent Unicode labels", () => {
    const candidate = validCandidate();

    question(candidate).options[0]!.label = "\u00E4";
    question(candidate).options[1]!.label = "a\u0308";

    expectIssue(
      candidate,
      "OPTION_LABEL_DUPLICATE",
      "questions[0].options[1].label",
    );
  });

  it("detects duplicate labels with surrounding whitespace", () => {
    const candidate = validCandidate();

    question(candidate).options[0]!.label = "Matyox";
    question(candidate).options[1]!.label = " Matyox ";

    expectIssue(
      candidate,
      "OPTION_LABEL_DUPLICATE",
      "questions[0].options[1].label",
    );
  });

  it("preserves distinct vowel diacritics", () => {
    const candidate = validCandidate();

    question(candidate).options[0]!.label = "a";
    question(candidate).options[1]!.label = "ä";

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("preserves case distinctions", () => {
    const candidate = validCandidate();

    question(candidate).options[0]!.label = "Matyox";
    question(candidate).options[1]!.label = "matyox";

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("rejects null characters in stored text", () => {
    const candidate = validCandidate();

    question(candidate).prompt = "Matyox\u0000";

    expectIssue(candidate, "TEXT_INVALID", "questions[0].prompt");
  });

  it("rejects isolated Unicode surrogates", () => {
    const candidate = validCandidate();

    question(candidate).prompt = "\uD800";

    expectIssue(candidate, "TEXT_INVALID", "questions[0].prompt");
  });

  it("accepts valid supplementary Unicode characters", () => {
    const candidate = validCandidate();

    draft(candidate).instructions = "Selecciona una opción. 📚";

    expect(validatePublication(candidate).valid).toBe(true);
  });
});

describe("official assessment publication: correction and weights", () => {
  it("requires a correct option", () => {
    const candidate = validCandidate();

    question(candidate).rubric = {};

    expectIssue(candidate, "CORRECT_OPTION_REQUIRED", "questions[0].rubric");
  });

  it("rejects a foreign correct option", () => {
    const candidate = validCandidate();

    question(candidate).rubric = {
      correctOptionKey: uuid(999),
    };

    expectIssue(candidate, "CORRECT_OPTION_INVALID", "questions[0].rubric");
  });

  it("rejects a non-string correct option", () => {
    const candidate = validCandidate();

    question(candidate).rubric = {
      correctOptionKey: true,
    };

    expectIssue(candidate, "CORRECT_OPTION_INVALID", "questions[0].rubric");
  });

  it.each([null, [], "invalid", 123])(
    "rejects malformed rubric: %j",
    (rubric) => {
      const candidate = validCandidate();

      question(candidate).rubric = rubric;

      expectIssue(candidate, "RUBRIC_INVALID", "questions[0].rubric");
    },
  );

  it("rejects additional rubric properties", () => {
    const candidate = validCandidate();

    question(candidate).rubric = {
      correctOptionKey: uuid(7),
      correct: true,
    };

    expectIssue(candidate, "RUBRIC_INVALID", "questions[0].rubric");
  });

  it.each(["0.0001", "1", "1.2345", "99999.9999"])(
    "accepts decimal weight %s",
    (weight) => {
      const candidate = validCandidate();

      question(candidate).weight = weight;

      expect(validatePublication(candidate).valid).toBe(true);
    },
  );

  it.each([
    "0",
    "0.0000",
    "-1",
    "100000",
    "1.23456",
    "1e3",
    "NaN",
    "Infinity",
    "",
  ])("rejects invalid decimal weight %s", (weight) => {
    const candidate = validCandidate();

    question(candidate).weight = weight;

    expectIssue(candidate, "QUESTION_WEIGHT_INVALID", "questions[0].weight");
  });

  it.each(["70", "70.0", "70.00"])("accepts pass mark %s", (passMark) => {
    const candidate = validCandidate();

    draft(candidate).passMark = passMark;

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it.each(["0", "69", "71", "100", "70.001"])(
    "rejects pass mark %s",
    (passMark) => {
      const candidate = validCandidate();

      draft(candidate).passMark = passMark;

      expectIssue(candidate, "PASS_MARK_INVALID", "passMark");
    },
  );

  it.each([0, 1, 3, 10])("rejects maxAttempts=%s", (attempts) => {
    const candidate = validCandidate();

    draft(candidate).maxAttempts = attempts;

    expectIssue(candidate, "MAX_ATTEMPTS_INVALID", "maxAttempts");
  });
});

describe("official assessment publication: state and configuration", () => {
  it("rejects archived assessments", () => {
    const candidate = validCandidate();

    candidate.status = "ARCHIVED";

    expectIssue(candidate, "ASSESSMENT_STATUS_INVALID", "status");
  });

  it("rejects unsupported scope", () => {
    const candidate = validCandidate();

    candidate.scope = "COURSE";

    expectIssue(candidate, "ASSESSMENT_SCOPE_UNSUPPORTED", "scope");
  });

  it("rejects unsupported retention", () => {
    const candidate = validCandidate();

    candidate.retention = "LATEST";

    expectIssue(candidate, "ASSESSMENT_RETENTION_INVALID", "retention");
  });

  it.each([0, -1, 1.5, 2147483647])("rejects revision %s", (revision) => {
    const candidate = validCandidate();

    candidate.revision = revision;

    expectIssue(candidate, "ASSESSMENT_REVISION_INVALID", "revision");
  });

  it("requires a complete academic hierarchy", () => {
    const candidate = validCandidate();

    candidate.unitId = null;

    expectIssue(candidate, "ACADEMIC_HIERARCHY_INVALID", "scope");
  });

  it("requires an editable draft", () => {
    const candidate = validCandidate();

    candidate.drafts = [];

    expectIssue(candidate, "EDITABLE_DRAFT_REQUIRED", "draftVersion");
  });

  it("rejects multiple editable drafts", () => {
    const candidate = validCandidate();

    const additional = structuredClone(draft(candidate));

    additional.id = uuid(999);

    candidate.drafts.push(additional);

    expectIssue(candidate, "MULTIPLE_EDITABLE_DRAFTS", "draftVersion");
  });

  it("rejects a sealed version", () => {
    const candidate = validCandidate();

    draft(candidate).sealedAt = new Date("2027-01-01T00:00:00Z");

    expectIssue(candidate, "VERSION_ALREADY_SEALED", "sealedAt");
  });

  it("rejects unsupported grading algorithms", () => {
    const candidate = validCandidate();

    draft(candidate).algorithm = "unknown-v2";

    expectIssue(candidate, "ALGORITHM_UNSUPPORTED", "algorithm");
  });

  it("rejects drafts with existing attempts", () => {
    const candidate = validCandidate();

    draft(candidate).attemptCount = 1;

    expectIssue(candidate, "DRAFT_HAS_ATTEMPTS", "attempts");
  });
});

describe("official assessment publication: dates", () => {
  const opens = "2027-02-01T08:00:00Z";
  const closes = "2027-02-15T18:00:00Z";

  it("accepts an evaluation without scheduled dates", () => {
    expect(validatePublication(validCandidate()).valid).toBe(true);
  });

  it("accepts a valid availability period", () => {
    const candidate = validCandidate();

    draft(candidate).opensAt = new Date(opens);
    draft(candidate).closesAt = new Date(closes);

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it.each(["opensAt", "closesAt", "releaseAt"] as const)(
    "rejects an invalid %s",
    (field) => {
      const candidate = validCandidate();

      draft(candidate)[field] = new Date("invalid");

      expectIssue(candidate, "DATE_INVALID", field);
    },
  );

  it("rejects closing before opening", () => {
    const candidate = validCandidate();

    draft(candidate).opensAt = new Date(closes);
    draft(candidate).closesAt = new Date(opens);

    expectIssue(candidate, "DATE_RANGE_INVALID", "closesAt");
  });

  it("rejects equal opening and closing dates", () => {
    const candidate = validCandidate();

    draft(candidate).opensAt = new Date(opens);
    draft(candidate).closesAt = new Date(opens);

    expectIssue(candidate, "DATE_RANGE_INVALID", "closesAt");
  });

  it("rejects an unknown solution policy", () => {
    const candidate = validCandidate();

    draft(candidate).solutionPolicy = "IMMEDIATE";

    expectIssue(candidate, "SOLUTION_POLICY_INVALID", "solutionPolicy");
  });

  it("rejects releaseAt under NEVER", () => {
    const candidate = validCandidate();

    draft(candidate).releaseAt = new Date(closes);

    expectIssue(candidate, "RELEASE_DATE_INVALID", "releaseAt");
  });

  it("requires closing and release dates under AFTER_RELEASE", () => {
    const candidate = validCandidate();

    draft(candidate).solutionPolicy = "AFTER_RELEASE";

    expectIssue(candidate, "RELEASE_DATE_INVALID", "releaseAt");
  });

  it("rejects release before closing", () => {
    const candidate = validCandidate();

    draft(candidate).solutionPolicy = "AFTER_RELEASE";
    draft(candidate).closesAt = new Date(closes);
    draft(candidate).releaseAt = new Date(opens);

    expectIssue(candidate, "RELEASE_DATE_INVALID", "releaseAt");
  });

  it.each([closes, "2027-02-20T08:00:00Z"])(
    "accepts release at %s",
    (release) => {
      const candidate = validCandidate();

      draft(candidate).solutionPolicy = "AFTER_RELEASE";
      draft(candidate).closesAt = new Date(closes);
      draft(candidate).releaseAt = new Date(release);

      expect(validatePublication(candidate).valid).toBe(true);
    },
  );
});

describe("official assessment publication: structural integrity", () => {
  it("rejects invalid version identifiers", () => {
    const candidate = validCandidate();

    draft(candidate).id = "invalid";

    expectIssue(candidate, "IDENTIFIER_INVALID", "draftVersion.id");
  });

  it("rejects invalid question identifiers", () => {
    const candidate = validCandidate();

    question(candidate).id = "invalid";

    expectIssue(candidate, "IDENTIFIER_INVALID", "questions[0].id");
  });

  it("rejects invalid option identifiers", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.id = "invalid";

    expectIssue(candidate, "IDENTIFIER_INVALID", "questions[0].options[1].id");
  });

  it("rejects duplicate option identifiers", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.id = uuid(7);

    expectIssue(
      candidate,
      "IDENTIFIER_DUPLICATE",
      "questions[0].options[1].id",
    );
  });

  it("rejects identifiers shared by questions and options", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.id = question(candidate).id;

    expectIssue(
      candidate,
      "IDENTIFIER_DUPLICATE",
      "questions[0].options[1].id",
    );
  });

  it.each([-1, 1.5, 2147483648])("rejects question position %s", (position) => {
    const candidate = validCandidate();

    question(candidate).position = position;

    expectIssue(candidate, "POSITION_INVALID", "questions[0].position");
  });

  it("rejects duplicate question positions", () => {
    const candidate = validCandidate();

    const additional = structuredClone(question(candidate));

    additional.id = uuid(100);
    additional.options[0]!.id = uuid(101);
    additional.options[1]!.id = uuid(102);

    additional.rubric = {
      correctOptionKey: uuid(101),
    };

    draft(candidate).questions.push(additional);

    expectIssue(candidate, "POSITION_DUPLICATE", "questions[1].position");
  });

  it("rejects duplicate option positions", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.position = 0;

    expectIssue(
      candidate,
      "POSITION_DUPLICATE",
      "questions[0].options[1].position",
    );
  });

  it("rejects invalid option positions", () => {
    const candidate = validCandidate();

    question(candidate).options[1]!.position = -1;

    expectIssue(
      candidate,
      "POSITION_INVALID",
      "questions[0].options[1].position",
    );
  });

  it("rejects multimedia references", () => {
    const candidate = validCandidate();

    question(candidate).mediaId = uuid(100);

    expectIssue(candidate, "QUESTION_MEDIA_UNSUPPORTED", "questions[0].media");
  });

  it("rejects multimedia snapshots", () => {
    const candidate = validCandidate();

    question(candidate).mediaSnapshot = {};

    expectIssue(candidate, "QUESTION_MEDIA_UNSUPPORTED", "questions[0].media");
  });

  it("rejects matching pairs", () => {
    const candidate = validCandidate();

    question(candidate).pairCount = 1;

    expectIssue(candidate, "QUESTION_PAIRS_UNSUPPORTED", "questions[0].pairs");
  });
});

describe("official assessment publication: boundaries", () => {
  it.each([50, 51])("checks the question limit with %s questions", (count) => {
    const candidate = validCandidate();
    const template = question(candidate);

    draft(candidate).questions = Array.from({ length: count }, (_, index) => {
      const item = structuredClone(template);
      const base = 100 + index * 3;

      item.id = uuid(base);
      item.position = index;

      item.options[0]!.id = uuid(base + 1);
      item.options[1]!.id = uuid(base + 2);

      item.rubric = {
        correctOptionKey: uuid(base + 1),
      };

      return item;
    });

    if (count === 50) {
      expect(validatePublication(candidate).valid).toBe(true);
    } else {
      expectIssue(candidate, "QUESTION_COUNT_INVALID", "questions");
    }
  });

  it.each([10, 11])("checks the option limit with %s options", (count) => {
    const candidate = validCandidate();

    question(candidate).options = Array.from({ length: count }, (_, index) => ({
      id: uuid(100 + index),
      position: index,
      label: `Opción ${index + 1}`,
    }));

    question(candidate).rubric = {
      correctOptionKey: uuid(100),
    };

    if (count === 10) {
      expect(validatePublication(candidate).valid).toBe(true);
    } else {
      expectIssue(candidate, "OPTION_COUNT_INVALID", "questions[0].options");
    }
  });

  it("accepts maximum permitted text lengths", () => {
    const candidate = validCandidate();

    draft(candidate).title = "a".repeat(200);
    draft(candidate).instructions = "a".repeat(5000);

    question(candidate).prompt = "a".repeat(2000);
    question(candidate).feedback = "a".repeat(2000);

    question(candidate).options[0]!.label = "a".repeat(500);

    expect(validatePublication(candidate).valid).toBe(true);
  });

  it("rejects texts exceeding permitted lengths", () => {
    const candidate = validCandidate();

    draft(candidate).title = "a".repeat(201);
    draft(candidate).instructions = "a".repeat(5001);

    question(candidate).prompt = "a".repeat(2001);
    question(candidate).feedback = "a".repeat(2001);

    question(candidate).options[0]!.label = "a".repeat(501);

    const result = validatePublication(candidate);

    expect(result.valid).toBe(false);

    const textIssues = result.issues.filter(
      (issue) => issue.code === "TEXT_INVALID",
    );

    expect(textIssues).toHaveLength(5);

    expect(textIssues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "title",
        "instructions",
        "questions[0].prompt",
        "questions[0].feedback",
        "questions[0].options[0].label",
      ]),
    );
  });
});

describe("official assessment publication: stored integrity", () => {
  it("accepts a candidate with verified stored integrity", () => {
    const result = validateStoredPublication(validCandidate(), {
      hierarchyMatches: true,
      publishedVersionMatches: true,
    });

    expect(result).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("rejects an inconsistent academic hierarchy", () => {
    const result = validateStoredPublication(validCandidate(), {
      hierarchyMatches: false,
      publishedVersionMatches: true,
    });

    expect(result.valid).toBe(false);

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "ACADEMIC_HIERARCHY_INVALID",
        path: "scope",
      }),
    );
  });

  it("rejects an inconsistent published version", () => {
    const result = validateStoredPublication(validCandidate(), {
      hierarchyMatches: true,
      publishedVersionMatches: false,
    });

    expect(result.valid).toBe(false);

    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "PUBLISHED_VERSION_INVALID",
        path: "publishedVersionId",
      }),
    );
  });

  it("combines stored integrity and academic content issues", () => {
    const candidate = validCandidate();

    question(candidate).prompt = "";

    const result = validateStoredPublication(candidate, {
      hierarchyMatches: false,
      publishedVersionMatches: false,
    });

    expect(result.valid).toBe(false);

    expect(result.issues).toHaveLength(3);

    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "QUESTION_PROMPT_REQUIRED",
        "ACADEMIC_HIERARCHY_INVALID",
        "PUBLISHED_VERSION_INVALID",
      ]),
    );
  });
});
