import type {
  CreateAssessmentInput,
  AssessmentSolutionPolicy,
} from "@/lib/admin-assessments-client";

// ==========================================
// TIPOS
// ==========================================

export type AssessmentFormValues = {
  levelId: string;
  unitId: string;
  title: string;
  instructions: string;
  solutionPolicy: AssessmentSolutionPolicy;
  opensAt: string;
  closesAt: string;
  releaseAt: string;
};

type AcademicLevel = {
  id: string;
  units: {
    id: string;
  }[];
};

export type ValidationResult =
  | {
      valid: true;
      input: CreateAssessmentInput;
    }
  | {
      valid: false;
      errors: string[];
    };

// ==========================================
// CONVERSIÓN DE FECHAS
// ==========================================

function parseDate(value: string): string | null {
  if (!value) {
    return null;
  }

  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    throw new Error("INVALID_DATE");
  }

  // Hora de Guatemala: UTC-06:00.

  const date = new Date(`${value}:00-06:00`);

  if (!Number.isFinite(date.getTime())) {
    throw new Error("INVALID_DATE");
  }

  // Comprobar que JavaScript no haya normalizado
  // una fecha inválida.

  const localDate = new Date(date.getTime() - 6 * 60 * 60 * 1000);

  const iso = date.toISOString();

  if (localDate.toISOString().slice(0, 16) !== value || iso.length !== 24) {
    throw new Error("INVALID_DATE");
  }

  return iso;
}

// ==========================================
// VALIDAR FORMULARIO
// ==========================================

export function validateAssessmentForm(
  values: AssessmentFormValues,
  levels: AcademicLevel[],
): ValidationResult {
  const errors: string[] = [];

  const title = values.title.trim();

  // ========================================
  // ESTRUCTURA ACADÉMICA
  // ========================================

  const level = levels.find((item) => item.id === values.levelId);

  if (!level) {
    errors.push("Selecciona un nivel válido.");
  }

  if (!level || !level.units.some((unit) => unit.id === values.unitId)) {
    errors.push("Selecciona una unidad perteneciente al nivel.");
  }

  // ========================================
  // INFORMACIÓN GENERAL
  // ========================================

  if (!title) {
    errors.push("El título de la evaluación es obligatorio.");
  }

  if (title.length > 200) {
    errors.push("El título no puede superar los 200 caracteres.");
  }

  if (values.instructions.length > 5000) {
    errors.push("Las instrucciones no pueden superar los 5000 caracteres.");
  }

  // ========================================
  // CONVERTIR FECHAS
  // ========================================

  let opensAt: string | null = null;

  let closesAt: string | null = null;

  let releaseAt: string | null = null;

  try {
    opensAt = parseDate(values.opensAt);

    closesAt = parseDate(values.closesAt);

    releaseAt = parseDate(values.releaseAt);
  } catch {
    errors.push("Una o más fechas ingresadas no son válidas.");
  }

  // ========================================
  // VALIDAR APERTURA Y CIERRE
  // ========================================

  if (opensAt && closesAt && Date.parse(closesAt) <= Date.parse(opensAt)) {
    errors.push("La fecha de cierre debe ser posterior a la apertura.");
  }

  // ========================================
  // POLÍTICA DE SOLUCIONES
  // ========================================

  if (values.solutionPolicy === "NEVER") {
    if (values.releaseAt) {
      errors.push(
        "No se permite una fecha de liberación cuando las soluciones están deshabilitadas.",
      );
    }
  } else if (values.solutionPolicy === "AFTER_RELEASE") {
    if (!closesAt) {
      errors.push(
        "Debes establecer una fecha de cierre para liberar las soluciones.",
      );
    }

    if (!releaseAt) {
      errors.push("Debes establecer una fecha de liberación de soluciones.");
    }

    if (closesAt && releaseAt && Date.parse(releaseAt) < Date.parse(closesAt)) {
      errors.push(
        "La liberación de soluciones debe ser igual o posterior al cierre.",
      );
    }
  } else {
    errors.push("La política de soluciones no es válida.");
  }

  // ========================================
  // RESULTADO
  // ========================================

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
    };
  }

  return {
    valid: true,

    input: {
      scope: "UNIT",
      levelId: values.levelId,
      unitId: values.unitId,
      title,
      instructions: values.instructions,
      retention: "HIGHEST",
      maxAttempts: 2,
      passMark: "70.00",
      solutionPolicy: values.solutionPolicy,
      opensAt,
      closesAt,
      releaseAt,
    },
  };
}
