import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../errors/app-error.js";
import {
  canonicalAttemptUuid,
  decideAttemptStart,
  effectiveAttemptState,
  failAttemptIntegrity,
  inspectAttemptContent,
  parseAttemptContext,
  parseAttemptVersion,
  parseStoredAttempt,
} from "./assessment.attempt-policy.js";
import type {
  AttemptContext,
  AttemptExpirationPlan,
  AttemptQuestion,
  AttemptStartDecision,
  AttemptVersion,
  HistoricalAttemptInput,
  StoredAttempt,
} from "./assessment.attempt-policy.js";
import type { StartOrReplayAttemptDataDto } from "./assessment.attempt-dto.js";
import {
  projectAttemptCreation,
  projectAttemptReplay,
} from "./assessment.attempt-projection.js";
import {
  attemptSelect,
  attemptVersionSelect,
  readAttemptQuestions,
  readAttemptServerNow,
  toAttemptVersionSnapshot,
} from "./assessment.attempt-read-repository.js";

// ======================================================
// CONTRATOS INTERNOS DEL REPOSITORIO
// ======================================================

interface LockedId {
  id: string;
}

type LockedAssessment = AttemptContext["assessment"] & {
  levelId: string | null;
  unitId: string | null;
};

interface LockedEnrollment {
  id: string;
  courseId: string;
  userId: string;
}

export interface LockedAttemptScope {
  assessment: LockedAssessment;
  enrollment: AttemptContext["enrollment"];
}

// ======================================================
// VALIDACIÓN DE RESULTADOS SQL
// ======================================================

function oneOrNull<T>(rows: readonly T[]): T | null {
  if (rows.length > 1) {
    failAttemptIntegrity();
  }

  return rows[0] ?? null;
}

function matchesLockedId(
  rows: readonly LockedId[],
  expectedId: string,
): boolean {
  const row = oneOrNull(rows);

  if (!row) {
    return false;
  }

  if (canonicalAttemptUuid(row.id) !== expectedId) {
    failAttemptIntegrity();
  }

  return true;
}

// ======================================================
// BLOQUEO Y AUTORIZACIÓN DEL ÁMBITO ACADÉMICO
// ======================================================

// Función interna de infraestructura.
//
// Debe ejecutarse exclusivamente dentro de la futura
// transacción interactiva ReadCommitted del POST.
//
// No inicia transacciones propias.
// No crea inscripciones.
// No modifica evaluaciones.
// No materializa vencimientos.

export async function lockAttemptStartScope(
  tx: Prisma.TransactionClient,
  assessmentId: string,
  userId: string,
): Promise<LockedAttemptScope | null> {
  const id = canonicalAttemptUuid(assessmentId);
  const actorId = canonicalAttemptUuid(userId);

  // ====================================================
  // 1. BLOQUEAR Y REVALIDAR AL ACTOR
  // ====================================================

  const actors = await tx.$queryRaw<LockedId[]>`
    SELECT id
    FROM public.users
    WHERE id = ${actorId}::uuid
      AND role = 'USER'
      AND status = 'ACTIVE'
    FOR SHARE
  `;

  if (!matchesLockedId(actors, actorId)) {
    throw new AppError(
      403,
      "INSUFFICIENT_PERMISSIONS",
      "La cuenta no está autorizada.",
    );
  }

  // ====================================================
  // 2. BLOQUEAR LA EVALUACIÓN
  // ====================================================

  const assessments = await tx.$queryRaw<LockedAssessment[]>`
      SELECT
        id,
        course_id AS "courseId",
        level_id AS "levelId",
        unit_id AS "unitId",
        scope::text AS scope,
        retention::text AS retention,
        status::text AS status,
        published_version_id AS "publishedVersionId"
      FROM public.assessments
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;

  const assessment = oneOrNull(assessments);

  if (!assessment) {
    return null;
  }

  if (canonicalAttemptUuid(assessment.id) !== id) {
    failAttemptIntegrity();
  }

  // DRAFT y evaluaciones fuera del piloto
  // no deben iniciar ni recuperar intentos.

  if (
    assessment.status === "DRAFT" ||
    assessment.scope !== "UNIT" ||
    assessment.retention !== "HIGHEST"
  ) {
    return null;
  }

  if (assessment.status !== "PUBLISHED" && assessment.status !== "ARCHIVED") {
    failAttemptIntegrity();
  }

  if (
    assessment.levelId === null ||
    assessment.unitId === null ||
    assessment.publishedVersionId === null
  ) {
    failAttemptIntegrity();
  }

  const courseId = canonicalAttemptUuid(assessment.courseId);

  const levelId = canonicalAttemptUuid(assessment.levelId);

  const unitId = canonicalAttemptUuid(assessment.unitId);

  canonicalAttemptUuid(assessment.publishedVersionId);

  // ====================================================
  // 3. BLOQUEAR LA INSCRIPCIÓN PROPIA
  // ====================================================

  const enrollments = await tx.$queryRaw<LockedEnrollment[]>`
      SELECT
        id,
        course_id AS "courseId",
        user_id AS "userId"
      FROM public.enrollments
      WHERE user_id = ${actorId}::uuid
        AND course_id = ${courseId}::uuid
      FOR NO KEY UPDATE
    `;

  const enrollment = oneOrNull(enrollments);

  if (!enrollment) {
    return null;
  }

  if (
    canonicalAttemptUuid(enrollment.userId) !== actorId ||
    canonicalAttemptUuid(enrollment.courseId) !== courseId
  ) {
    failAttemptIntegrity();
  }

  const enrollmentId = canonicalAttemptUuid(enrollment.id);

  // ====================================================
  // 4. BLOQUEAR EL CURSO
  // ====================================================

  const courses = await tx.$queryRaw<LockedId[]>`
    SELECT id
    FROM public.courses
    WHERE id = ${courseId}::uuid
      AND status = 'PUBLISHED'
      AND deleted_at IS NULL
    FOR SHARE
  `;

  if (!matchesLockedId(courses, courseId)) {
    return null;
  }

  // ====================================================
  // 5. BLOQUEAR EL NIVEL
  // ====================================================

  const levels = await tx.$queryRaw<LockedId[]>`
    SELECT id
    FROM public.course_levels
    WHERE id = ${levelId}::uuid
      AND course_id = ${courseId}::uuid
      AND status = 'PUBLISHED'
      AND deleted_at IS NULL
    FOR SHARE
  `;

  if (!matchesLockedId(levels, levelId)) {
    return null;
  }

  // ====================================================
  // 6. BLOQUEAR LA UNIDAD
  // ====================================================

  const units = await tx.$queryRaw<LockedId[]>`
    SELECT id
    FROM public.course_units
    WHERE id = ${unitId}::uuid
      AND level_id = ${levelId}::uuid
      AND status = 'PUBLISHED'
      AND deleted_at IS NULL
    FOR SHARE
  `;

  if (!matchesLockedId(units, unitId)) {
    return null;
  }

  // ====================================================
  // ÁMBITO ACADÉMICO AUTORIZADO
  // ====================================================

  return {
    assessment: {
      id,
      courseId,
      levelId,
      unitId,
      scope: assessment.scope,
      retention: assessment.retention,
      status: assessment.status,
      publishedVersionId: canonicalAttemptUuid(assessment.publishedVersionId),
    },

    enrollment: {
      id: enrollmentId,
      courseId,
    },
  };
}

//
// ======================================================
// CANDIDATOS DE INICIO E IDEMPOTENCIA
// ======================================================

export type LockedAttemptCandidates =
  | {
      kind: "COLLISION";
    }
  | {
      kind: "REPLAY";
      attempt: StoredAttempt;
      serverNow: Date;
    }
  | {
      kind: "NEW";
      openAttempt: StoredAttempt | null;
      serverNow: Date;
    };

const attemptRequestLookupSelect = {
  id: true,
  assessmentId: true,
  enrollmentId: true,
  courseId: true,
  requestId: true,
} satisfies Prisma.AssessmentAttemptSelect;

//
// ======================================================
// RELECTURA DE INTENTOS BLOQUEADOS
// ======================================================

async function readLockedAttempt(
  tx: Prisma.TransactionClient,
  scope: LockedAttemptScope,
  attemptId: string,
) {
  const row = await tx.assessmentAttempt.findFirst({
    where: {
      id: attemptId,
      assessmentId: scope.assessment.id,
      enrollmentId: scope.enrollment.id,
      courseId: scope.enrollment.courseId,
    },

    select: attemptSelect,
  });

  if (!row) {
    failAttemptIntegrity();
  }

  if (
    canonicalAttemptUuid(row.id) !== attemptId ||
    canonicalAttemptUuid(row.assessmentId) !== scope.assessment.id ||
    canonicalAttemptUuid(row.enrollmentId) !== scope.enrollment.id ||
    canonicalAttemptUuid(row.courseId) !== scope.enrollment.courseId
  ) {
    failAttemptIntegrity();
  }

  return row;
}

//
// ======================================================
// RESOLVER IDEMPOTENCIA Y BLOQUEAR INTENTOS
// ======================================================

// Precondición:
// lockAttemptStartScope ya autorizó y bloqueó el ámbito.
//
// Esta función debe ejecutarse dentro de la misma
// transacción interactiva ReadCommitted.
//
// No crea intentos ni materializa vencimientos.

export async function lockAttemptCandidates(
  tx: Prisma.TransactionClient,
  scope: LockedAttemptScope,
  requestId: string,
): Promise<LockedAttemptCandidates> {
  const request = canonicalAttemptUuid(requestId);

  const assessmentId = canonicalAttemptUuid(scope.assessment.id);

  const enrollmentId = canonicalAttemptUuid(scope.enrollment.id);

  const courseId = canonicalAttemptUuid(scope.enrollment.courseId);

  // ====================================================
  // 7.1. BUSCAR REQUEST ID EN LA INSCRIPCIÓN
  // ====================================================

  const existing = await tx.assessmentAttempt.findFirst({
    where: {
      enrollmentId,
      requestId: request,
    },

    select: attemptRequestLookupSelect,
  });

  if (existing) {
    // Verificar el resultado antes de decidir
    // si pertenece a la evaluación solicitada.

    const existingId = canonicalAttemptUuid(existing.id);

    const existingAssessmentId = canonicalAttemptUuid(existing.assessmentId);

    if (
      canonicalAttemptUuid(existing.enrollmentId) !== enrollmentId ||
      canonicalAttemptUuid(existing.courseId) !== courseId ||
      canonicalAttemptUuid(existing.requestId) !== request
    ) {
      failAttemptIntegrity();
    }

    // ==================================================
    // 7.2. COLISIÓN CON OTRA EVALUACIÓN
    // ==================================================

    if (existingAssessmentId !== assessmentId) {
      // No bloquear otra evaluación ni su intento.
      // No devolver identificadores ajenos al path.

      return {
        kind: "COLLISION",
      };
    }

    // ==================================================
    // 7.3. BLOQUEAR EL INTENTO ORIGINAL
    // ==================================================

    const locked = await tx.$queryRaw<LockedId[]>`
        SELECT id
        FROM public.assessment_attempts
        WHERE id = ${existingId}::uuid
          AND assessment_id = ${assessmentId}::uuid
          AND enrollment_id = ${enrollmentId}::uuid
          AND course_id = ${courseId}::uuid
          AND request_id = ${request}::uuid
        FOR UPDATE
      `;

    if (!matchesLockedId(locked, existingId)) {
      failAttemptIntegrity();
    }

    const row = await readLockedAttempt(tx, scope, existingId);

    // Leer el reloj después de adquirir el bloqueo.

    const serverNow = await readAttemptServerNow(tx);

    const attempt = parseStoredAttempt(row, serverNow);

    if (attempt.requestId !== request) {
      failAttemptIntegrity();
    }

    return {
      kind: "REPLAY",
      attempt,
      serverNow,
    };
  }

  // ====================================================
  // 7.4. CLAVE NUEVA: BUSCAR OPEN PROPIO
  // ====================================================

  const openRows = await tx.$queryRaw<LockedId[]>`
      SELECT id
      FROM public.assessment_attempts
      WHERE assessment_id = ${assessmentId}::uuid
        AND enrollment_id = ${enrollmentId}::uuid
        AND course_id = ${courseId}::uuid
        AND state = 'OPEN'
      ORDER BY id ASC
      LIMIT 2
      FOR UPDATE
    `;

  // La base debe garantizar como máximo un OPEN.
  // No aceptar múltiples registros silenciosamente.

  const open = oneOrNull(openRows);

  if (!open) {
    const serverNow = await readAttemptServerNow(tx);

    return {
      kind: "NEW",
      openAttempt: null,
      serverNow,
    };
  }

  // ====================================================
  // 7.5. RELEER EL OPEN BLOQUEADO
  // ====================================================

  const openId = canonicalAttemptUuid(open.id);

  const row = await readLockedAttempt(tx, scope, openId);

  // ====================================================
  // 8. RELOJ POSTGRESQL DESPUÉS DE LOS BLOQUEOS
  // ====================================================

  const serverNow = await readAttemptServerNow(tx);

  const attempt = parseStoredAttempt(row, serverNow);

  if (attempt.state !== "OPEN" || attempt.requestId === request) {
    failAttemptIntegrity();
  }

  return {
    kind: "NEW",
    openAttempt: attempt,
    serverNow,
  };
}

//
// ======================================================
// LECTURA DE VERSIONES DE INTENTOS
// ======================================================

export async function readAttemptVersion(
  tx: Prisma.TransactionClient,
  assessmentId: string,
  versionId: string,
) {
  const parentId = canonicalAttemptUuid(assessmentId);

  const id = canonicalAttemptUuid(versionId);

  const version = await tx.assessmentVersion.findFirst({
    where: {
      id,
      assessmentId: parentId,
      sealedAt: {
        not: null,
      },
    },

    select: attemptVersionSelect,
  });

  if (!version) {
    failAttemptIntegrity();
  }

  if (
    canonicalAttemptUuid(version.id) !== id ||
    canonicalAttemptUuid(version.assessmentId) !== parentId ||
    version.sealedAt === null
  ) {
    failAttemptIntegrity();
  }

  return toAttemptVersionSnapshot(version);
}

//
// ======================================================
// RESULTADOS TRANSACCIONALES
// ======================================================

type StartRejectionCode = Extract<
  AttemptStartDecision,
  { kind: "REJECT" }
>["code"];

export type AttemptStartRepositoryResult =
  | {
      kind: "SUCCESS";
      data: StartOrReplayAttemptDataDto;
    }
  | {
      kind: "REJECT";
      code: "ATTEMPT_ALREADY_OPEN";
      attemptId: string;
    }
  | {
      kind: "REJECT";
      code: Exclude<StartRejectionCode, "ATTEMPT_ALREADY_OPEN">;
    };

function toStartRejection(
  decision: Extract<AttemptStartDecision, { kind: "REJECT" }>,
): AttemptStartRepositoryResult {
  if (decision.code === "ATTEMPT_ALREADY_OPEN") {
    return {
      kind: "REJECT",
      code: decision.code,
      attemptId: canonicalAttemptUuid(decision.attemptId),
    };
  }

  return {
    kind: "REJECT",
    code: decision.code,
  };
}

// ======================================================
// MATERIALIZACIÓN CONTROLADA DE VENCIMIENTOS
// ======================================================

async function materializeAttemptExpiration(
  tx: Prisma.TransactionClient,
  context: AttemptContext,
  attempt: StoredAttempt,
  plan: AttemptExpirationPlan,
): Promise<void> {
  // La decisión del motor debe corresponder exactamente
  // al intento recuperado bajo bloqueo.

  if (
    context.assessment.status !== "PUBLISHED" ||
    attempt.id !== plan.id ||
    attempt.revision !== plan.expectedRevision ||
    attempt.assessmentId !== context.assessment.id ||
    attempt.enrollmentId !== context.enrollment.id ||
    attempt.courseId !== context.enrollment.courseId ||
    attempt.state !== "OPEN" ||
    attempt.expiresAt === null ||
    attempt.expiresAt > context.serverNow ||
    attempt.revision >= 2147483647
  ) {
    failAttemptIntegrity();
  }

  const updated = await tx.assessmentAttempt.updateMany({
    where: {
      id: plan.id,
      assessmentId: context.assessment.id,
      enrollmentId: context.enrollment.id,
      courseId: context.enrollment.courseId,
      state: "OPEN",
      revision: plan.expectedRevision,
      expiresAt: {
        lte: context.serverNow,
      },
    },

    data: {
      state: "EXPIRED",

      revision: {
        increment: 1,
      },
    },
  });

  // Bajo los bloqueos establecidos debe actualizarse
  // exactamente una fila.

  if (updated.count !== 1) {
    failAttemptIntegrity();
  }
}

// ======================================================
// CREACIÓN CONTROLADA DEL INTENTO
// ======================================================

async function createLockedAttempt(
  tx: Prisma.TransactionClient,
  context: AttemptContext,
  requestId: string,
  decision: Extract<AttemptStartDecision, { kind: "CREATE" }>,
  version: AttemptVersion,
  questions: AttemptQuestion[],
): Promise<StartOrReplayAttemptDataDto> {
  const id = canonicalAttemptUuid(randomUUID());

  if (
    context.assessment.status !== "PUBLISHED" ||
    decision.versionId !== version.id ||
    decision.versionId !== context.assessment.publishedVersionId
  ) {
    failAttemptIntegrity();
  }

  const created = await tx.assessmentAttempt.create({
    data: {
      id,
      assessmentId: context.assessment.id,
      courseId: context.assessment.courseId,
      enrollmentId: context.enrollment.id,
      versionId: decision.versionId,
      requestId,
      number: decision.number,
      revision: 1,
      state: "OPEN",
    },

    select: attemptSelect,
  });

  // PostgreSQL asigna startedAt y expiresAt mediante
  // official_attempt_guard.
  //
  // Obtener nuevamente el reloj SQL después del INSERT.

  const serverNow = await readAttemptServerNow(tx);

  const attempt = parseStoredAttempt(created, serverNow);

  // Verificar los valores realmente devueltos
  // por la operación de persistencia.

  if (
    attempt.id !== id ||
    attempt.assessmentId !== context.assessment.id ||
    attempt.courseId !== context.assessment.courseId ||
    attempt.enrollmentId !== context.enrollment.id ||
    attempt.versionId !== decision.versionId ||
    attempt.requestId !== requestId ||
    attempt.number !== decision.number ||
    attempt.revision !== 1 ||
    attempt.state !== "OPEN"
  ) {
    failAttemptIntegrity();
  }

  return projectAttemptCreation({
    context: {
      assessment: context.assessment,
      enrollment: context.enrollment,
      serverNow,
    },

    attempt,

    version,

    questions,
  });
}

// ======================================================
// REPOSITORIO TRANSACCIONAL DE INICIO DE INTENTOS
// ======================================================

const attemptStartTransaction = {
  async start(
    assessmentId: string,
    userId: string,
    requestId: string,
  ): Promise<AttemptStartRepositoryResult> {
    const id = canonicalAttemptUuid(assessmentId);

    const actorId = canonicalAttemptUuid(userId);

    const request = canonicalAttemptUuid(requestId);

    return prisma.$transaction(
      async (tx): Promise<AttemptStartRepositoryResult> => {
        // ==============================================
        // 1. AUTORIZAR Y BLOQUEAR ÁMBITO ACADÉMICO
        // ==============================================

        const scope = await lockAttemptStartScope(tx, id, actorId);

        if (!scope) {
          return {
            kind: "REJECT",
            code: "ASSESSMENT_NOT_FOUND",
          };
        }

        // ==============================================
        // 2. RESOLVER IDEMPOTENCIA Y BLOQUEAR INTENTO
        // ==============================================

        const candidates = await lockAttemptCandidates(tx, scope, request);

        if (candidates.kind === "COLLISION") {
          return {
            kind: "REJECT",
            code: "ATTEMPT_REQUEST_CONFLICT",
          };
        }

        const context = parseAttemptContext({
          assessment: scope.assessment,
          enrollment: scope.enrollment,
          serverNow: candidates.serverNow,
        });

        // ==============================================
        // 3. RECUPERAR EL INTENTO ORIGINAL
        // ==============================================

        if (candidates.kind === "REPLAY") {
          return replayLockedAttempt(tx, context, request, candidates.attempt);
        }

        // ==============================================
        // 4. PREPARAR POSIBLE INICIO NUEVO
        // ==============================================

        const openAttempt = candidates.openAttempt;

        const openAttempts: HistoricalAttemptInput[] = [];

        if (openAttempt) {
          const historicalVersion = await readAttemptVersion(
            tx,
            context.assessment.id,
            openAttempt.versionId,
          );

          openAttempts.push({
            attempt: openAttempt,

            version: historicalVersion,
          });
        }

        const hasEffectiveOpen =
          openAttempt !== null &&
          effectiveAttemptState(openAttempt, context.serverNow) === "OPEN";

        let publishedVersion: AttemptVersion | null = null;

        let questions: AttemptQuestion[] | undefined;

        let attemptsConsumed = 0;

        // No consultar la publicación actual cuando
        // existe un OPEN vigente o el padre está archivado.

        if (!hasEffectiveOpen && context.assessment.status === "PUBLISHED") {
          const publishedVersionId = context.assessment.publishedVersionId;

          if (!publishedVersionId) {
            failAttemptIntegrity();
          }

          const storedVersion = await readAttemptVersion(
            tx,
            context.assessment.id,
            publishedVersionId,
          );

          publishedVersion = parseAttemptVersion(
            storedVersion,
            context.assessment.id,
          );

          questions = await readAttemptQuestions(tx, publishedVersion.id);

          const content = inspectAttemptContent(publishedVersion, questions);

          // El contenido incompatible no necesita
          // consultar el consumo histórico.

          if (content.supported) {
            attemptsConsumed = await tx.assessmentAttempt.count({
              where: {
                enrollmentId: context.enrollment.id,

                assessmentId: context.assessment.id,
              },
            });
          }
        }

        // ==============================================
        // 5. DECISIÓN DEL MOTOR PURO D2.3
        // ==============================================

        const decision = decideAttemptStart({
          context,

          requestId: request,

          replay: null,

          openAttempts,

          publishedVersion,

          questions,

          attemptsConsumed,
        });

        // La recuperación original se resolvió antes.

        if (decision.kind === "REPLAY") {
          failAttemptIntegrity();
        }

        // ==============================================
        // 6. MATERIALIZAR VENCIMIENTO AUTORIZADO
        // ==============================================

        if (decision.expire) {
          if (!openAttempt) {
            failAttemptIntegrity();
          }

          // Solo CREATE, CLOSED y ATTEMPTS_EXHAUSTED
          // pueden materializar un vencimiento.

          if (
            decision.kind === "REJECT" &&
            decision.code !== "ASSESSMENT_CLOSED" &&
            decision.code !== "ASSESSMENT_ATTEMPTS_EXHAUSTED"
          ) {
            failAttemptIntegrity();
          }

          await materializeAttemptExpiration(
            tx,
            context,
            openAttempt,
            decision.expire,
          );
        }

        // ==============================================
        // 7. RECHAZO ACADÉMICO CON COMMIT CONTROLADO
        // ==============================================

        if (decision.kind === "REJECT") {
          // Retornar, no lanzar AppError.
          //
          // Si se materializó un vencimiento autorizado,
          // la transacción debe poder confirmarlo.

          return toStartRejection(decision);
        }

        // ==============================================
        // 8. CREAR EL NUEVO INTENTO
        // ==============================================

        if (!publishedVersion || !questions) {
          failAttemptIntegrity();
        }

        const data = await createLockedAttempt(
          tx,
          context,
          request,
          decision,
          publishedVersion,
          questions,
        );

        return {
          kind: "SUCCESS",
          data,
        };
      },

      {
        isolationLevel: "ReadCommitted",
      },
    );
  },
};

//
// ======================================================
// RECUPERACIÓN DEL INTENTO ORIGINAL
// ======================================================

async function replayLockedAttempt(
  tx: Prisma.TransactionClient,
  context: AttemptContext,
  requestId: string,
  attempt: StoredAttempt,
): Promise<AttemptStartRepositoryResult> {
  const version = await readAttemptVersion(
    tx,
    context.assessment.id,
    attempt.versionId,
  );

  const questions =
    effectiveAttemptState(attempt, context.serverNow) === "OPEN"
      ? await readAttemptQuestions(tx, attempt.versionId)
      : undefined;

  const decision = decideAttemptStart({
    context,

    requestId,

    replay: {
      attempt,
      version,
      questions,
    },

    openAttempts: [],

    publishedVersion: null,

    questions: undefined,

    attemptsConsumed: 0,
  });

  if (decision.kind !== "REPLAY" || decision.attemptId !== attempt.id) {
    failAttemptIntegrity();
  }

  return {
    kind: "SUCCESS",

    data: projectAttemptReplay({
      context,
      attempt,
      version,
      questions,
    }),
  };
}

//
// ======================================================
// CLASIFICACIÓN CONSERVADORA DE ERRORES SQL / PRISMA
// ======================================================

type AttemptInfrastructureFailure =
  | "RECOGNIZED_UNIQUE"
  | "TEMPORARY"
  | "UNEXPECTED";

const recognizedAttemptUniqueConstraints = new Set<string>([
  "assessment_attempts_enrollment_id_request_id_key",

  "assessment_attempts_enrollment_id_assessment_id_number_key",

  "official_one_open",
]);

const temporaryPrismaCodes = new Set<string>([
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
  "P2028",
  "P2034",
]);

const temporarySqlStates = new Set<string>([
  "08001",
  "08003",
  "08006",
  "40001",
  "40P01",
  "55P03",
  "57P01",
]);

function errorRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function sameConstraintFields(
  target: readonly unknown[],
  expected: readonly string[],
): boolean {
  return (
    target.length === expected.length &&
    expected.every((field) => target.includes(field))
  );
}

function attemptUniqueTargetIdentity(target: unknown): string | null {
  if (typeof target === "string") {
    return recognizedAttemptUniqueConstraints.has(target) ? target : null;
  }

  if (!Array.isArray(target)) {
    return null;
  }

  const recognizedFields = [
    {
      name: "assessment_attempts_enrollment_id_request_id_key",

      fields: [
        ["enrollmentId", "requestId"],
        ["enrollment_id", "request_id"],
      ],
    },

    {
      name: "assessment_attempts_enrollment_id_assessment_id_number_key",

      fields: [
        ["enrollmentId", "assessmentId", "number"],
        ["enrollment_id", "assessment_id", "number"],
      ],
    },

    {
      name: "official_one_open",

      fields: [
        ["enrollmentId", "assessmentId"],
        ["enrollment_id", "assessment_id"],
      ],
    },
  ];

  for (const constraint of recognizedFields) {
    if (
      constraint.fields.some((fields) => sameConstraintFields(target, fields))
    ) {
      return constraint.name;
    }
  }

  return null;
}

//
// ======================================================
// METADATOS ESTRUCTURADOS DEL ADAPTADOR POSTGRESQL
// ======================================================

function readAdapterCause(
  meta: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const adapterError = errorRecord(meta?.driverAdapterError);

  return errorRecord(adapterError?.cause);
}

function readAdapterUniqueIdentity(
  cause: Record<string, unknown>,
): string | null {
  if (
    cause.originalCode !== "23505" ||
    cause.kind !== "UniqueConstraintViolation"
  ) {
    return null;
  }

  const constraint = errorRecord(cause.constraint);

  return attemptUniqueTargetIdentity(constraint?.fields);
}

export function classifyAttemptInfrastructureFailure(
  error: unknown,
): AttemptInfrastructureFailure {
  const row = errorRecord(error);

  if (!row) {
    return "UNEXPECTED";
  }

  const code = row.code;

  if (typeof code !== "string") {
    return "UNEXPECTED";
  }

  const meta = errorRecord(row.meta);

  const adapterCause = readAdapterCause(meta);

  // ====================================================
  // PRISMA: VIOLACIÓN DE UNICIDAD
  // ====================================================

  if (code === "P2002") {
    if (
      meta?.modelName !== undefined &&
      meta.modelName !== "AssessmentAttempt"
    ) {
      return "UNEXPECTED";
    }

    const target = meta?.target;

    const targetIdentity = attemptUniqueTargetIdentity(target);

    // Formato tradicional de Prisma.

    if (meta?.driverAdapterError === undefined) {
      return targetIdentity !== null ? "RECOGNIZED_UNIQUE" : "UNEXPECTED";
    }

    // Formato anidado del adaptador PostgreSQL.

    if (!adapterCause) {
      return "UNEXPECTED";
    }

    const adapterIdentity = readAdapterUniqueIdentity(adapterCause);

    if (adapterIdentity === null) {
      return "UNEXPECTED";
    }

    // Si ambos formatos están presentes,
    // deben identificar la misma restricción.

    if (target !== undefined && targetIdentity !== adapterIdentity) {
      return "UNEXPECTED";
    }

    return "RECOGNIZED_UNIQUE";
  }

  // ====================================================
  // SQLSTATE DIRECTO O ENVUELTO POR PRISMA
  // ====================================================

  let sqlState = code === "P2010" ? meta?.code : code;

  if (code === "P2010" && meta?.driverAdapterError !== undefined) {
    if (!adapterCause || typeof adapterCause.originalCode !== "string") {
      return "UNEXPECTED";
    }

    // Los dos códigos deben ser coherentes
    // cuando ambos están disponibles.

    if (sqlState !== undefined && sqlState !== adapterCause.originalCode) {
      return "UNEXPECTED";
    }

    sqlState = adapterCause.originalCode;
  }

  // ====================================================
  // UNICIDAD SQL
  // ====================================================

  if (sqlState === "23505") {
    const constraint = code === "P2010" ? meta?.constraint : row.constraint;

    const constraintIdentity =
      typeof constraint === "string" &&
      recognizedAttemptUniqueConstraints.has(constraint)
        ? constraint
        : null;

    if (code === "P2010" && adapterCause) {
      if (
        meta?.modelName !== undefined &&
        meta.modelName !== "AssessmentAttempt"
      ) {
        return "UNEXPECTED";
      }

      const adapterIdentity = readAdapterUniqueIdentity(adapterCause);

      if (adapterIdentity === null) {
        return "UNEXPECTED";
      }

      if (constraint !== undefined && constraintIdentity !== adapterIdentity) {
        return "UNEXPECTED";
      }

      return "RECOGNIZED_UNIQUE";
    }

    return constraintIdentity !== null ? "RECOGNIZED_UNIQUE" : "UNEXPECTED";
  }

  // ====================================================
  // INDISPONIBILIDAD O CONFLICTO TRANSACCIONAL
  // ====================================================

  if (
    temporaryPrismaCodes.has(code) ||
    (typeof sqlState === "string" && temporarySqlStates.has(sqlState))
  ) {
    return "TEMPORARY";
  }

  // No interpretar mensajes libres.
  // No convertir 23514 en rechazo académico.
  // No considerar una colisión de PK como replay.

  return "UNEXPECTED";
}
// ======================================================
// RECUPERACIÓN LIMITADA DESPUÉS DE UN CONFLICTO
// ======================================================

async function recoverAttemptStart(
  assessmentId: string,
  userId: string,
  requestId: string,
): Promise<AttemptStartRepositoryResult | null> {
  return prisma.$transaction(
    async (tx) => {
      // Renovar la autorización.
      // No reutilizar el contexto de la transacción fallida.

      const scope = await lockAttemptStartScope(tx, assessmentId, userId);

      if (!scope) {
        return {
          kind: "REJECT",
          code: "ASSESSMENT_NOT_FOUND",
        };
      }

      // Recuperación limitada exclusivamente a la
      // asociación de la clave original.

      const existing = await tx.assessmentAttempt.findFirst({
        where: {
          enrollmentId: scope.enrollment.id,
          requestId,
        },

        select: attemptRequestLookupSelect,
      });

      if (!existing) {
        return null;
      }

      const candidates = await lockAttemptCandidates(tx, scope, requestId);

      if (candidates.kind === "COLLISION") {
        return {
          kind: "REJECT",
          code: "ATTEMPT_REQUEST_CONFLICT",
        };
      }

      if (candidates.kind !== "REPLAY") {
        failAttemptIntegrity();
      }

      const context = parseAttemptContext({
        assessment: scope.assessment,

        enrollment: scope.enrollment,

        serverNow: candidates.serverNow,
      });

      return replayLockedAttempt(tx, context, requestId, candidates.attempt);
    },

    {
      isolationLevel: "ReadCommitted",
    },
  );
}

// ======================================================
// ERRORES PÚBLICOS SANITIZADOS
// ======================================================

function temporaryAttemptFailure(): AppError {
  return new AppError(
    503,

    "ASSESSMENT_ATTEMPT_TEMPORARILY_UNAVAILABLE",

    "El servicio de intentos no está disponible temporalmente. Si repites la solicitud, utiliza la misma clave de inicio.",
  );
}

function unexpectedAttemptStartFailure(): AppError {
  return new AppError(
    500,

    "ASSESSMENT_ATTEMPT_START_FAILED",

    "No fue posible completar el inicio del intento.",
  );
}

function unresolvedAttemptStartConflict(): AppError {
  return new AppError(
    409,

    "ATTEMPT_START_CONFLICT",

    "No fue posible confirmar el inicio del intento debido a un conflicto. Conserva la clave original.",
  );
}

//
// ======================================================
// REPOSITORIO PÚBLICO DE INICIO
// ======================================================

export const assessmentAttemptRepository = {
  async start(
    assessmentId: string,
    userId: string,
    requestId: string,
  ): Promise<AttemptStartRepositoryResult> {
    const id = canonicalAttemptUuid(assessmentId);

    const actorId = canonicalAttemptUuid(userId);

    const request = canonicalAttemptUuid(requestId);

    try {
      // Esperar la finalización completa de la
      // transacción, incluido el COMMIT.

      return await attemptStartTransaction.start(id, actorId, request);
    } catch (error: unknown) {
      // Conservar errores de dominio e integridad
      // generados explícitamente por nuestro código.

      if (error instanceof AppError) {
        throw error;
      }

      const failure = classifyAttemptInfrastructureFailure(error);

      // ================================================
      // CONFLICTO DE UNICIDAD RECONOCIDO
      // ================================================

      if (failure === "RECOGNIZED_UNIQUE") {
        let recovered: AttemptStartRepositoryResult | null;

        try {
          // La transacción original ya terminó.
          // No reutilizar su TransactionClient.

          recovered = await recoverAttemptStart(id, actorId, request);
        } catch (recoveryError: unknown) {
          if (recoveryError instanceof AppError) {
            throw recoveryError;
          }

          // No fue posible completar la conciliación.
          // No afirmar que el intento no existe.
          // No repetir automáticamente la escritura.

          throw temporaryAttemptFailure();
        }

        if (recovered !== null) {
          return recovered;
        }

        throw unresolvedAttemptStartConflict();
      }

      // ================================================
      // INDISPONIBILIDAD / CONFLICTO TRANSACCIONAL
      // ================================================

      if (failure === "TEMPORARY") {
        // El resultado puede ser incierto,
        // especialmente ante pérdida de conexión
        // durante el COMMIT.
        //
        // No repetir la transacción automáticamente.

        throw temporaryAttemptFailure();
      }

      // ================================================
      // ERROR INESPERADO
      // ================================================

      throw unexpectedAttemptStartFailure();
    }
  },
};
