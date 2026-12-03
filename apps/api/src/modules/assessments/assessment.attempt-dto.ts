import type {
  ActivityType,
  AssessmentAttemptState,
} from "../../generated/prisma/enums.js";
import type { StudentAssessmentVersionDto } from "./assessment.student-dto.js";

// Contratos D2.1; no validan ni eliminan campos privados en runtime.
// La lectura y proyección por lista blanca se implementarán en etapas posteriores.
export type AttemptPersistedState = AssessmentAttemptState;
export type AttemptEffectiveState = AssessmentAttemptState;
export type AttemptContentStatus = "RESOLVABLE" | "CLOSED" | "UNSUPPORTED";
export type AttemptConditionsDto = StudentAssessmentVersionDto;

interface AttemptIdentityFields {
  id: string;
  assessmentId: string;
  versionId: string;
  // Enteros 1..2147483647. La versión pública debe coincidir con versionId.
  number: number;
  revision: number;
  // ISO UTC con milisegundos, obtenidos del reloj SQL; nunca del navegador.
  startedAt: string;
  expiresAt: string | null;
}

type Identity<
  State extends AttemptPersistedState,
  Effective extends AttemptEffectiveState,
  Content extends AttemptContentStatus,
  Resume extends boolean,
> = AttemptIdentityFields & {
  state: State;
  effectiveState: Effective;
  contentStatus: Content;
  canResume: Resume;
};

export type ResolvableAttemptIdentityDto = Identity<"OPEN", "OPEN", "RESOLVABLE", true>;
export type UnsupportedAttemptIdentityDto = Identity<"OPEN", "OPEN", "UNSUPPORTED", false>;
export type ElapsedAttemptIdentityDto = Identity<"OPEN", "EXPIRED", "CLOSED", false>;
export type SubmittedAttemptIdentityDto = Identity<"SUBMITTED", "SUBMITTED", "CLOSED", false>;
export type ExpiredAttemptIdentityDto = Identity<"EXPIRED", "EXPIRED", "CLOSED", false>;

export type NonResolvableAttemptIdentityDto =
  | UnsupportedAttemptIdentityDto
  | ElapsedAttemptIdentityDto
  | SubmittedAttemptIdentityDto
  | ExpiredAttemptIdentityDto;
export type AttemptIdentityDto =
  | ResolvableAttemptIdentityDto
  | NonResolvableAttemptIdentityDto;

// El INSERT sigue OPEN aunque el reloj posterior ya alcance expiresAt.
// UNSUPPORTED nunca es un resultado de creación: no debe consumir oportunidad.
export type CreatedAttemptIdentityDto =
  | ResolvableAttemptIdentityDto
  | ElapsedAttemptIdentityDto;

export interface MultipleChoiceOptionDto {
  // Clave pública local c1..c10; no UUID ni posición original de persistencia.
  key: string;
  label: string;
}

export interface MultipleChoiceQuestionDto {
  id: string;
  type: Extract<ActivityType, "MULTIPLE_CHOICE">;
  prompt: string;
  options: MultipleChoiceOptionDto[];
}

// Límites a verificar en la futura proyección: 1..50 preguntas, 2..10 opciones,
// prompt hasta 2000 y label hasta 500 unidades UTF-16; texto válido sin alterar
// Unicode, diéresis ni apóstrofos. Estos tipos no ejecutan esa validación.
export interface OwnMultipleChoiceAnswerDto {
  optionKey: string;
}

export interface OwnAssessmentResponseDto {
  questionId: string;
  answer: OwnMultipleChoiceAnswerDto;
}

interface AttemptContextDto {
  // Reutiliza D1: passMark decimal string con dos posiciones, fechas ISO o null.
  version: AttemptConditionsDto;
  serverNow: string;
}

export interface StartAttemptDataDto extends AttemptContextDto {
  outcome: "CREATED";
  attempt: CreatedAttemptIdentityDto;
}

export interface ReplayAttemptDataDto extends AttemptContextDto {
  outcome: "REPLAYED";
  attempt: AttemptIdentityDto;
}

export type StartOrReplayAttemptDataDto = StartAttemptDataDto | ReplayAttemptDataDto;

export interface ResolvableAttemptDetailDto extends AttemptContextDto {
  attempt: ResolvableAttemptIdentityDto;
  questions: MultipleChoiceQuestionDto[];
  responses: OwnAssessmentResponseDto[];
}

export interface AttemptMetadataDto extends AttemptContextDto {
  attempt: NonResolvableAttemptIdentityDto;
  questions: null;
  responses: null;
}

export type AttemptDetailDataDto = ResolvableAttemptDetailDto | AttemptMetadataDto;

// 201 solo CREATED; 200 solo REPLAYED. El controlador HTTP queda fuera de D2.2.
export interface StartAttemptResponseDto {
  success: true;
  data: StartAttemptDataDto;
}
export interface ReplayAttemptResponseDto {
  success: true;
  data: ReplayAttemptDataDto;
}
export type StartOrReplayAttemptResponseDto = StartAttemptResponseDto | ReplayAttemptResponseDto;
export interface AttemptDetailResponseDto {
  success: true;
  data: AttemptDetailDataDto;
}

export const ATTEMPT_ERROR_CODES = [
  "VALIDATION_ERROR",
  "AUTHENTICATION_REQUIRED",
  "INVALID_SESSION",
  "CSRF_ORIGIN_DENIED",
  "INSUFFICIENT_PERMISSIONS",
  "ASSESSMENT_NOT_FOUND",
  "ASSESSMENT_ATTEMPT_NOT_FOUND",
  "ATTEMPT_REQUEST_CONFLICT",
  "ATTEMPT_ALREADY_OPEN",
  "ASSESSMENT_NOT_YET_OPEN",
  "ASSESSMENT_CLOSED",
  "ASSESSMENT_ATTEMPTS_EXHAUSTED",
  "ASSESSMENT_CONTENT_UNSUPPORTED",
  "ATTEMPT_START_CONFLICT",
  "ASSESSMENT_ATTEMPT_INTEGRITY_FAILED",
  "ASSESSMENT_ATTEMPT_START_FAILED",
  "ASSESSMENT_ATTEMPT_READ_FAILED",
  "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",
] as const;

export type AttemptErrorCode = (typeof ATTEMPT_ERROR_CODES)[number];
export interface AttemptAlreadyOpenDetailsDto {
  attemptId: string;
}

export type AttemptErrorDto =
  | {
      code: "VALIDATION_ERROR";
      message: string;
      details?: { field: string; message: string }[];
    }
  | {
      code: "ATTEMPT_ALREADY_OPEN";
      message: string;
      details: AttemptAlreadyOpenDetailsDto;
    }
  | {
      code: Exclude<AttemptErrorCode, "VALIDATION_ERROR" | "ATTEMPT_ALREADY_OPEN">;
      message: string;
      details?: never;
    };

export interface AttemptErrorResponseDto {
  success: false;
  error: AttemptErrorDto;
}
