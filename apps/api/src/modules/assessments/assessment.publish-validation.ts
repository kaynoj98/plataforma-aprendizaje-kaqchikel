export interface PublicationOption {
  id: string;
  position: number;
  label: string;
}

export interface PublicationQuestion {
  id: string;
  type: string;
  position: number;
  prompt: string;
  weight: string;
  rubric: unknown;
  options: PublicationOption[];
}

export interface PublicationDraft {
  title: string;
  instructions: string;
  passMark: string;
  maxAttempts: number;
  questions: PublicationQuestion[];
}

export interface PublicationStoredQuestion extends PublicationQuestion {
  feedback: string;
  mediaId: string | null;
  mediaSnapshot: unknown;
  pairCount: number;
}

export interface PublicationVersion extends PublicationDraft {
  id: string;
  sealedAt: Date | null;
  algorithm: string;

  opensAt: Date | null;
  closesAt: Date | null;
  releaseAt: Date | null;
  solutionPolicy: string;

  attemptCount: number;

  questions: PublicationStoredQuestion[];
}

export interface PublicationCandidate {
  id: string;
  courseId: string;
  levelId: string | null;
  unitId: string | null;

  scope: string;
  status: string;
  retention: string;
  revision: number;

  drafts: PublicationVersion[];
}

export type PublicationIssueCode =
  | "TITLE_REQUIRED"
  | "QUESTION_COUNT_INVALID"
  | "QUESTION_TYPE_UNSUPPORTED"
  | "QUESTION_PROMPT_REQUIRED"
  | "QUESTION_WEIGHT_INVALID"
  | "OPTION_COUNT_INVALID"
  | "OPTION_LABEL_REQUIRED"
  | "OPTION_LABEL_DUPLICATE"
  | "CORRECT_OPTION_REQUIRED"
  | "CORRECT_OPTION_INVALID"
  | "RUBRIC_INVALID"
  | "PASS_MARK_INVALID"
  | "MAX_ATTEMPTS_INVALID"
  | "ASSESSMENT_STATUS_INVALID"
  | "ASSESSMENT_SCOPE_UNSUPPORTED"
  | "ASSESSMENT_RETENTION_INVALID"
  | "ASSESSMENT_REVISION_INVALID"
  | "ACADEMIC_HIERARCHY_INVALID"
  | "EDITABLE_DRAFT_REQUIRED"
  | "MULTIPLE_EDITABLE_DRAFTS"
  | "VERSION_ALREADY_SEALED"
  | "ALGORITHM_UNSUPPORTED"
  | "DRAFT_HAS_ATTEMPTS"
  | "DATE_INVALID"
  | "DATE_RANGE_INVALID"
  | "SOLUTION_POLICY_INVALID"
  | "RELEASE_DATE_INVALID"
  | "QUESTION_MEDIA_UNSUPPORTED"
  | "QUESTION_PAIRS_UNSUPPORTED"
  | "IDENTIFIER_INVALID"
  | "IDENTIFIER_DUPLICATE"
  | "POSITION_INVALID"
  | "POSITION_DUPLICATE"
  | "TEXT_INVALID"
  | "PUBLISHED_VERSION_INVALID";

export interface PublicationIssue {
  code: PublicationIssueCode;
  path: string;
  message: string;
}

export interface PublicationValidationResult {
  valid: boolean;
  issues: PublicationIssue[];
}

function hasText(value: string): boolean {
  return value.trim().length > 0;
}

function normalizeLabel(value: string): string {
  return value.normalize("NFC").trim();
}

function isPositiveWeight(value: string): boolean {
  return /^\d{1,5}(?:\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
    value,
  );
}

function isValidPosition(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

function isValidDate(value: Date | null): boolean {
  return (
    value === null ||
    (value instanceof Date && Number.isFinite(value.getTime()))
  );
}

function isValidStoredText(value: string, maxLength: number): boolean {
  return (
    value.length <= maxLength &&
    !value.includes("\u0000") &&
    !/[\uD800-\uDFFF]/u.test(value)
  );
}

export function validatePublicationContent(
  draft: PublicationDraft,
): PublicationValidationResult {
  const issues: PublicationIssue[] = [];

  function addIssue(
    code: PublicationIssueCode,
    path: string,
    message: string,
  ): void {
    issues.push({ code, path, message });
  }

  // Assessment configuration.

  if (!hasText(draft.title)) {
    addIssue(
      "TITLE_REQUIRED",
      "title",
      "El título de la evaluación es obligatorio.",
    );
  }

  if (!/^70(?:\.0{1,2})?$/.test(draft.passMark)) {
    addIssue(
      "PASS_MARK_INVALID",
      "passMark",
      "La nota mínima de aprobación debe ser de 70 puntos.",
    );
  }

  if (draft.maxAttempts !== 2) {
    addIssue(
      "MAX_ATTEMPTS_INVALID",
      "maxAttempts",
      "La evaluación debe permitir exactamente 2 intentos.",
    );
  }

  if (draft.questions.length < 1 || draft.questions.length > 50) {
    addIssue(
      "QUESTION_COUNT_INVALID",
      "questions",
      "La evaluación debe contener entre 1 y 50 preguntas.",
    );
  }

  // Academic question content.

  draft.questions.forEach((question, index) => {
    const path = `questions[${index}]`;

    if (question.type !== "MULTIPLE_CHOICE") {
      addIssue(
        "QUESTION_TYPE_UNSUPPORTED",
        `${path}.type`,
        "El tipo de pregunta todavía no está soportado.",
      );

      return;
    }

    if (!hasText(question.prompt)) {
      addIssue(
        "QUESTION_PROMPT_REQUIRED",
        `${path}.prompt`,
        "El enunciado de la pregunta es obligatorio.",
      );
    }

    if (!isPositiveWeight(question.weight)) {
      addIssue(
        "QUESTION_WEIGHT_INVALID",
        `${path}.weight`,
        "El peso de la pregunta debe ser un decimal positivo válido.",
      );
    }

    if (question.options.length < 2 || question.options.length > 10) {
      addIssue(
        "OPTION_COUNT_INVALID",
        `${path}.options`,
        "La pregunta debe contener entre 2 y 10 opciones.",
      );
    }

    const labels = new Set<string>();

    question.options.forEach((option, optionIndex) => {
      const optionPath = `${path}.options[${optionIndex}]`;

      const label = normalizeLabel(option.label);

      if (!hasText(label)) {
        addIssue(
          "OPTION_LABEL_REQUIRED",
          `${optionPath}.label`,
          "El texto de la opción es obligatorio.",
        );

        return;
      }

      if (labels.has(label)) {
        addIssue(
          "OPTION_LABEL_DUPLICATE",
          `${optionPath}.label`,
          "Las opciones de una pregunta deben ser diferentes.",
        );
      }

      labels.add(label);
    });

    // Private correction rubric.

    if (!isRecord(question.rubric)) {
      addIssue(
        "RUBRIC_INVALID",
        `${path}.rubric`,
        "La estructura de la rúbrica no es válida.",
      );

      return;
    }

    const rubric = question.rubric;

    if (Object.keys(rubric).some((key) => key !== "correctOptionKey")) {
      addIssue(
        "RUBRIC_INVALID",
        `${path}.rubric`,
        "La rúbrica contiene propiedades no permitidas.",
      );

      return;
    }

    if (!Object.prototype.hasOwnProperty.call(rubric, "correctOptionKey")) {
      addIssue(
        "CORRECT_OPTION_REQUIRED",
        `${path}.rubric`,
        "Debes seleccionar una respuesta correcta.",
      );

      return;
    }

    if (
      typeof rubric.correctOptionKey !== "string" ||
      !question.options.some((option) => option.id === rubric.correctOptionKey)
    ) {
      addIssue(
        "CORRECT_OPTION_INVALID",
        `${path}.rubric`,
        "La respuesta correcta debe pertenecer a la misma pregunta.",
      );
    }
  });

  return {
    valid: issues.length === 0,
    issues,
  };
}

export function validatePublication(
  candidate: PublicationCandidate,
): PublicationValidationResult {
  const issues: PublicationIssue[] = [];

  function addIssue(
    code: PublicationIssueCode,
    path: string,
    message: string,
  ): void {
    issues.push({ code, path, message });
  }

  // Assessment state and configuration.

  if (candidate.status !== "DRAFT" && candidate.status !== "PUBLISHED") {
    addIssue(
      "ASSESSMENT_STATUS_INVALID",
      "status",
      "El estado de la evaluación no permite su publicación.",
    );
  }

  if (candidate.scope !== "UNIT") {
    addIssue(
      "ASSESSMENT_SCOPE_UNSUPPORTED",
      "scope",
      "Actualmente solo se permiten evaluaciones de unidad.",
    );
  }

  if (candidate.retention !== "HIGHEST") {
    addIssue(
      "ASSESSMENT_RETENTION_INVALID",
      "retention",
      "Debe conservarse la calificación más alta.",
    );
  }

  if (
    !Number.isInteger(candidate.revision) ||
    candidate.revision < 1 ||
    candidate.revision > 2147483646
  ) {
    addIssue(
      "ASSESSMENT_REVISION_INVALID",
      "revision",
      "La revisión de la evaluación no es válida.",
    );
  }

  if (
    !isValidUuid(candidate.id) ||
    !isValidUuid(candidate.courseId) ||
    !candidate.levelId ||
    !isValidUuid(candidate.levelId) ||
    !candidate.unitId ||
    !isValidUuid(candidate.unitId)
  ) {
    addIssue(
      "ACADEMIC_HIERARCHY_INVALID",
      "scope",
      "La evaluación debe pertenecer a un curso, nivel y unidad válidos.",
    );
  }

  // Editable version.

  if (candidate.drafts.length !== 1) {
    addIssue(
      candidate.drafts.length === 0
        ? "EDITABLE_DRAFT_REQUIRED"
        : "MULTIPLE_EDITABLE_DRAFTS",
      "draftVersion",
      "Debe existir exactamente un borrador editable.",
    );

    return {
      valid: false,
      issues,
    };
  }

  const draft = candidate.drafts[0]!;

  if (!isValidUuid(draft.id)) {
    addIssue(
      "IDENTIFIER_INVALID",
      "draftVersion.id",
      "El identificador del borrador no es válido.",
    );
  }

  if (draft.sealedAt !== null) {
    addIssue(
      "VERSION_ALREADY_SEALED",
      "sealedAt",
      "Una versión sellada no puede publicarse nuevamente.",
    );
  }

  if (draft.algorithm !== "official-v1") {
    addIssue(
      "ALGORITHM_UNSUPPORTED",
      "algorithm",
      "El algoritmo de calificación no está soportado.",
    );
  }

  if (draft.attemptCount !== 0) {
    addIssue(
      "DRAFT_HAS_ATTEMPTS",
      "attempts",
      "El borrador no debe contener intentos registrados.",
    );
  }

  // Continue with date and integrity validation.
  // Date validation.

  const dateFields = [
    ["opensAt", draft.opensAt],
    ["closesAt", draft.closesAt],
    ["releaseAt", draft.releaseAt],
  ] as const;

  const datesValid = dateFields.every(([, value]) => isValidDate(value));

  for (const [field, value] of dateFields) {
    if (!isValidDate(value)) {
      addIssue("DATE_INVALID", field, "La fecha indicada no es válida.");
    }
  }

  if (
    datesValid &&
    draft.opensAt !== null &&
    draft.closesAt !== null &&
    draft.closesAt.getTime() <= draft.opensAt.getTime()
  ) {
    addIssue(
      "DATE_RANGE_INVALID",
      "closesAt",
      "La fecha de cierre debe ser posterior a la apertura.",
    );
  }

  // Solution release policy.

  if (
    draft.solutionPolicy !== "NEVER" &&
    draft.solutionPolicy !== "AFTER_RELEASE"
  ) {
    addIssue(
      "SOLUTION_POLICY_INVALID",
      "solutionPolicy",
      "La política de publicación de soluciones no es válida.",
    );
  }

  if (draft.solutionPolicy === "NEVER" && draft.releaseAt !== null) {
    addIssue(
      "RELEASE_DATE_INVALID",
      "releaseAt",
      "La política NEVER no permite una fecha de liberación.",
    );
  }

  if (draft.solutionPolicy === "AFTER_RELEASE") {
    if (draft.closesAt === null || draft.releaseAt === null) {
      addIssue(
        "RELEASE_DATE_INVALID",
        "releaseAt",
        "La publicación de soluciones requiere fecha de cierre y liberación.",
      );
    } else if (
      datesValid &&
      draft.releaseAt.getTime() < draft.closesAt.getTime()
    ) {
      addIssue(
        "RELEASE_DATE_INVALID",
        "releaseAt",
        "Las soluciones no pueden liberarse antes del cierre.",
      );
    }
  }

  // Structural integrity.

  const identifiers = new Set<string>();
  const questionPositions = new Set<number>();

  function checkIdentifier(id: string, path: string): void {
    if (!isValidUuid(id)) {
      addIssue("IDENTIFIER_INVALID", path, "El identificador no es válido.");
    }

    if (identifiers.has(id)) {
      addIssue(
        "IDENTIFIER_DUPLICATE",
        path,
        "El identificador está duplicado.",
      );
    }

    identifiers.add(id);
  }

  function checkPosition(
    position: number,
    positions: Set<number>,
    path: string,
  ): void {
    if (!isValidPosition(position)) {
      addIssue("POSITION_INVALID", path, "La posición no es válida.");
    }

    if (positions.has(position)) {
      addIssue("POSITION_DUPLICATE", path, "La posición está duplicada.");
    }

    positions.add(position);
  }

  function checkText(value: string, maxLength: number, path: string): void {
    if (!isValidStoredText(value, maxLength)) {
      addIssue(
        "TEXT_INVALID",
        path,
        "El texto supera el límite permitido o contiene caracteres inválidos.",
      );
    }
  }

  checkText(draft.title, 200, "title");
  checkText(draft.instructions, 5000, "instructions");

  draft.questions.forEach((question, index) => {
    const path = `questions[${index}]`;

    checkIdentifier(question.id, `${path}.id`);

    checkPosition(question.position, questionPositions, `${path}.position`);

    checkText(question.prompt, 2000, `${path}.prompt`);

    checkText(question.feedback, 2000, `${path}.feedback`);

    if (question.mediaId !== null || question.mediaSnapshot !== null) {
      addIssue(
        "QUESTION_MEDIA_UNSUPPORTED",
        `${path}.media`,
        "La multimedia todavía no está soportada en evaluaciones oficiales.",
      );
    }

    if (question.pairCount !== 0) {
      addIssue(
        "QUESTION_PAIRS_UNSUPPORTED",
        `${path}.pairs`,
        "Las parejas de palabras todavía no están soportadas.",
      );
    }

    const optionPositions = new Set<number>();

    question.options.forEach((option, optionIndex) => {
      const optionPath = `${path}.options[${optionIndex}]`;

      checkIdentifier(option.id, `${optionPath}.id`);

      checkPosition(option.position, optionPositions, `${optionPath}.position`);

      checkText(option.label, 500, `${optionPath}.label`);
    });
  });

  // Reuse academic content validation.

  const contentResult = validatePublicationContent(draft);

  issues.push(...contentResult.issues);

  return {
    valid: issues.length === 0,
    issues,
  };
}

export interface PublicationIntegrity {
  hierarchyMatches: boolean;
  publishedVersionMatches: boolean;
}

export function validateStoredPublication(
  candidate: PublicationCandidate,
  integrity: PublicationIntegrity,
): PublicationValidationResult {
  const result = validatePublication(candidate);
  const issues = [...result.issues];

  if (
    !integrity.hierarchyMatches &&
    !issues.some((issue) => issue.code === "ACADEMIC_HIERARCHY_INVALID")
  ) {
    issues.push({
      code: "ACADEMIC_HIERARCHY_INVALID",
      path: "scope",
      message:
        "El curso, nivel y unidad no pertenecen a la misma jerarquía académica.",
    });
  }

  if (!integrity.publishedVersionMatches) {
    issues.push({
      code: "PUBLISHED_VERSION_INVALID",
      path: "publishedVersionId",
      message:
        "La versión publicada no es coherente con el estado de la evaluación.",
    });
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}
