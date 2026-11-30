export type AssessmentAvailability =
  | "AVAILABLE"
  | "RESUMABLE"
  | "NOT_YET_OPEN"
  | "CLOSED"
  | "ATTEMPTS_EXHAUSTED";

export interface StudentAssessmentVersionDto {
  id: string;
  number: number;
  title: string;
  instructions: string;
  passMark: string;
  maxAttempts: number;
  opensAt: string | null;
  closesAt: string | null;
  solutionPolicy: "NEVER" | "AFTER_RELEASE";
  releaseAt: string | null;
}

export interface StudentResumableAttemptDto {
  id: string;
  number: number;
  state: "OPEN";
  versionId: string;
  revision: number;
  startedAt: string;
  expiresAt: string | null;
  version: StudentAssessmentVersionDto;
}

export interface StudentAssessmentDto {
  id: string;
  courseId: string;
  levelId: string;
  unitId: string;
  scope: "UNIT";
  status: "PUBLISHED" | "ARCHIVED";
  retention: "HIGHEST";

  publishedVersion: StudentAssessmentVersionDto;

  attemptsConsumed: number;
  remainingAttempts: number;

  availability: AssessmentAvailability;
  canStart: boolean;
  canResume: boolean;

  resumableAttempt: StudentResumableAttemptDto | null;
}

export interface StudentAssessmentPaginationDto {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface StudentAssessmentListDto {
  assessments: StudentAssessmentDto[];
  pagination: StudentAssessmentPaginationDto;
  serverNow: string;
}

export interface StudentAssessmentDetailDto {
  assessment: StudentAssessmentDto;
  serverNow: string;
}
