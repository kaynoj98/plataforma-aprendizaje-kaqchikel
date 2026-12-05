// ==========================================
// TIPOS DE CREACIÓN
// ==========================================

export type AssessmentSolutionPolicy = "NEVER" | "AFTER_RELEASE";

export type CreateAssessmentInput = {
  scope: "UNIT";
  levelId: string;
  unitId: string;
  title: string;
  instructions: string;
  retention: "HIGHEST";
  maxAttempts: 2;
  passMark: "70.00";
  solutionPolicy: AssessmentSolutionPolicy;
  opensAt: string | null;
  closesAt: string | null;
  releaseAt: string | null;
};

// ==========================================
// RESPUESTA EXITOSA
// ==========================================

export type CreatedAssessment = {
  id: string;
  courseId: string;
  levelId: string;
  unitId: string;
  status: "DRAFT";
  revision: number;
  draftVersionId: string;
};

// ==========================================
// RESULTADO DE LA SOLICITUD
// ==========================================

export type CreateAssessmentResult =
  | {
      success: true;
      assessment: CreatedAssessment;
    }
  | {
      success: false;
      status: number | null;
      message: string;
      uncertain: boolean;
    };

// ==========================================
// VALIDACIÓN DE IDENTIFICADORES
// ==========================================

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(
      value,
    )
  );
}

// ==========================================
// VALIDACIÓN DE OBJETOS
// ==========================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ==========================================
// MENSAJES DE ERROR
// ==========================================

function getErrorMessage(status: number): string {
  switch (status) {
    case 400:
    case 422:
      return "Revisa los datos ingresados en el formulario.";

    case 401:
      return "Tu sesión ha finalizado. Inicia sesión nuevamente.";

    case 403:
      return "No tienes autorización para realizar esta operación.";

    case 404:
      return "El curso, nivel, unidad o módulo solicitado no está disponible.";

    case 409:
      return "Existe un conflicto con el estado actual de los datos.";

    case 429:
      return "Se han realizado demasiadas solicitudes. Inténtalo más tarde.";

    default:
      return "No fue posible confirmar la creación de la evaluación.";
  }
}

// ==========================================
// CREAR EVALUACIÓN OFICIAL
// ==========================================

export async function createAdminAssessment(
  courseId: string,
  input: CreateAssessmentInput,
): Promise<CreateAssessmentResult> {
  if (!isUuid(courseId) || !isUuid(input.levelId) || !isUuid(input.unitId)) {
    return {
      success: false,
      status: null,
      message: "La estructura académica seleccionada no es válida.",
      uncertain: false,
    };
  }

  let response: Response;

  try {
    response = await fetch(`/api/v1/admin/courses/${courseId}/assessments`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",

      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },

      body: JSON.stringify(input),
    });
  } catch {
    return {
      success: false,
      status: null,
      message:
        "No fue posible confirmar la operación. Consulta el listado antes de volver a intentar.",
      uncertain: true,
    };
  }

  // ========================================
  // RESPUESTAS DE ERROR
  // ========================================

  if (!response.ok) {
    return {
      success: false,
      status: response.status,
      message: getErrorMessage(response.status),
      uncertain: ![400, 401, 403, 404, 409, 422, 429].includes(response.status),
    };
  }

  // ========================================
  // VALIDAR RESPUESTA EXITOSA
  // ========================================

  let result: unknown;

  try {
    result = await response.json();
  } catch {
    result = null;
  }

  if (
    response.status !== 201 ||
    !isRecord(result) ||
    result.success !== true ||
    !isRecord(result.data)
  ) {
    return {
      success: false,
      status: response.status,
      message: "La respuesta de la API no permite confirmar la creación.",
      uncertain: true,
    };
  }

  const data = result.data;

  if (
    !isUuid(data.id) ||
    !isUuid(data.draftVersionId) ||
    data.courseId !== courseId ||
    data.levelId !== input.levelId ||
    data.unitId !== input.unitId ||
    data.scope !== "UNIT" ||
    data.status !== "DRAFT" ||
    data.revision !== 1
  ) {
    return {
      success: false,
      status: response.status,
      message: "La evaluación recibida no coincide con los datos esperados.",
      uncertain: true,
    };
  }

  return {
    success: true,

    assessment: {
      id: data.id,
      courseId,
      levelId: input.levelId,
      unitId: input.unitId,
      status: "DRAFT",
      revision: 1,
      draftVersionId: data.draftVersionId,
    },
  };
}
