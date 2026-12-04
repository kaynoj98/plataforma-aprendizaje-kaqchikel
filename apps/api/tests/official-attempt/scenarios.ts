import type { Server } from "node:http";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";

import request, { type Response } from "supertest";

import { SESSION_COOKIE_NAME } from "../../src/modules/auth/auth.cookie.js";

import type {
  AttemptDetailDataDto,
  StartOrReplayAttemptDataDto,
} from "../../src/modules/assessments/assessment.attempt-dto.js";

import { sameInventory, type Journal } from "../official-draft/plan.js";

import { checked, observe, snapshot } from "./database.js";

import type { Fixtures } from "./fixtures.js";
import type { ScenarioEvidence } from "./execution.js";

type AssessmentFixture = Fixtures["assessments"][number];

type AttemptProbe =
  | {
      kind: "race";
      pids: Set<number>;
    }
  | {
      kind: "rollback";
      assessmentId: string;
      enrollmentId: string;
      versionId: string;
      requestId: string;
      reached: boolean;
    };

export const transactionProbe: {
  active: AttemptProbe | null;
} = {
  active: null,
};

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

function verifyStatus(response: Response, expected: number): void {
  ensure(
    response.status === expected &&
      response.headers["cache-control"] === "private, no-store",
    "D2_HTTP_STATUS_OR_CACHE",
  );
}

function verifyError(response: Response, status: number, code: string): void {
  verifyStatus(response, status);

  ensure(
    response.body.success === false && response.body.error?.code === code,
    "D2_HTTP_ERROR_MISMATCH",
  );
}

function startData(
  response: Response,
  expected: "CREATED" | "REPLAYED",
): StartOrReplayAttemptDataDto {
  verifyStatus(response, expected === "CREATED" ? 201 : 200);

  ensure(
    response.body.success === true && response.body.data?.outcome === expected,
    "D2_START_OUTCOME",
  );

  return response.body.data as StartOrReplayAttemptDataDto;
}

function verifyPrivateProjection(
  response: Response,
  assessment: AssessmentFixture,
): void {
  const serialized = JSON.stringify(response.body);

  ensure(
    !/"(rubric|correctOptionKey|feedback|passwordHash|tokenHash|requestId|enrollmentId)"/.test(
      serialized,
    ) &&
      !serialized.includes("D2_PRIVATE_FEEDBACK") &&
      assessment.optionIds.every((id) => !serialized.includes(id)),
    "D2_PRIVATE_CONTENT_EXPOSED",
  );
}

// ======================================================
// PERSISTENCIA INDEPENDIENTE
// ======================================================

async function readAttempts(assessment: AssessmentFixture) {
  return observe(async (client) => {
    const result = await client.query<{
      id: string;
      courseId: string;
      enrollmentId: string;
      versionId: string;
      requestId: string;
      number: number;
      revision: number;
      state: string;
      startedAt: Date;
      expiresAt: Date | null;
    }>(
      `
        SELECT
          id::text AS id,
          course_id::text AS "courseId",
          enrollment_id::text AS "enrollmentId",
          version_id::text AS "versionId",
          request_id::text AS "requestId",
          number,
          revision,
          state::text AS state,
          started_at AS "startedAt",
          expires_at AS "expiresAt"
        FROM public.assessment_attempts
        WHERE assessment_id = $1::uuid
        ORDER BY id
      `,
      [assessment.id],
    );

    return result.rows;
  });
}

async function verifyCreated(
  response: Response,
  f: Fixtures,
  assessment: AssessmentFixture,
  allowedReads: Set<string>,
) {
  const data = startData(response, "CREATED");

  const rows = await readAttempts(assessment);

  ensure(rows.length === 1, "D2_CREATED_ROW_COUNT");

  const row = rows[0]!;

  ensure(
    row.id === data.attempt.id &&
      row.courseId === f.courseId &&
      row.enrollmentId === f.enrollments[0]!.id &&
      row.versionId === assessment.versionId &&
      assessment.requestIds.some((id) => id === row.requestId) &&
      row.number === 1 &&
      row.revision === 1 &&
      row.state === "OPEN" &&
      data.attempt.state === "OPEN" &&
      data.attempt.assessmentId === assessment.id &&
      data.attempt.versionId === assessment.versionId &&
      data.version.id === assessment.versionId &&
      data.attempt.number === row.number &&
      data.attempt.revision === row.revision &&
      data.attempt.startedAt === row.startedAt.toISOString() &&
      data.attempt.expiresAt === (row.expiresAt?.toISOString() ?? null),
    "D2_CREATED_PERSISTENCE_MISMATCH",
  );

  verifyPrivateProjection(response, assessment);

  // Solo habilitar GET para IDs comprobados en PostgreSQL.
  allowedReads.add(row.id);

  return row;
}

// ======================================================
// CONCURRENCIA CON BLOQUEOS REALES
// ======================================================

async function coordinatedRace(
  assessment: AssessmentFixture,
  first: () => PromiseLike<Response>,
  second: () => PromiseLike<Response>,
): Promise<Response[]> {
  const probe: Extract<AttemptProbe, { kind: "race" }> = {
    kind: "race",
    pids: new Set<number>(),
  };

  let completion = Promise.resolve<PromiseSettledResult<Response>[]>([]);

  try {
    await checked(async (tx) => {
      // Mantener temporalmente el bloqueo del padre.
      // Las dos peticiones deberán esperar en PostgreSQL.

      const locker = await tx.$queryRaw<{ id: string; pid: number }[]>`
        SELECT id, pg_backend_pid() AS pid
        FROM public.assessments
        WHERE id = ${assessment.id}::uuid
        FOR UPDATE
      `;

      ensure(
        locker.length === 1 && locker[0]?.id === assessment.id,
        "D2_RACE_LOCK_MISSING",
      );

      const lockerPid = locker[0]!.pid;

      ensure(transactionProbe.active === null, "D2_RACE_PROBE_BUSY");

      transactionProbe.active = probe;

      completion = Promise.allSettled([first(), second()]);

      const deadline = performance.now() + 2500;

      let blocked = false;

      while (performance.now() < deadline) {
        if (probe.pids.size === 2) {
          const pids = [...probe.pids];

          blocked = await observe(async (client) => {
            const result = await client.query<{
              pid: number;
              blockers: number[];
            }>(
              `
                SELECT
                  pid,
                  pg_blocking_pids(pid) AS blockers
                FROM pg_stat_activity
                WHERE pid = ANY($1::int[])
              `,
              [pids],
            );

            const permitted = new Set([lockerPid, ...pids]);

            return (
              !pids.includes(lockerPid) &&
              result.rows.length === 2 &&
              result.rows.every(
                (row) =>
                  row.blockers.length > 0 &&
                  row.blockers.every((pid) => permitted.has(pid)),
              ) &&
              result.rows.some((row) => row.blockers.includes(lockerPid))
            );
          });

          if (blocked) {
            break;
          }
        }

        await pause(50);
      }

      ensure(blocked, "D2_REAL_CONCURRENCY_NOT_OBSERVED");

      // El COMMIT de esta transacción libera
      // el bloqueo y permite continuar a las peticiones.
    });
  } finally {
    // Esperar ambas peticiones incluso cuando falla
    // la observación de los bloqueos.

    await completion;

    transactionProbe.active = null;
  }

  const results = await completion;

  ensure(results.length === 2, "D2_RACE_RESULT_COUNT");

  return results.map((result) => {
    ensure(result.status === "fulfilled", "D2_RACE_TRANSPORT_FAILED");

    return result.value;
  });
}

// ======================================================
// VENCIMIENTO SEGUN EL RELOJ SQL
// ======================================================

async function waitForExpiration(attemptId: string): Promise<void> {
  const deadline = performance.now() + 35000;

  while (performance.now() < deadline) {
    const expired = await observe(async (client) => {
      const result = await client.query<{
        expired: boolean;
        valid: boolean;
      }>(
        `
          SELECT
            expires_at <= clock_timestamp() AS expired,
            (
              state = 'OPEN'
              AND revision = 1
              AND expires_at IS NOT NULL
            ) AS valid
          FROM public.assessment_attempts
          WHERE id = $1::uuid
        `,
        [attemptId],
      );

      ensure(
        result.rows.length === 1 && result.rows[0]?.valid === true,
        "D2_EXPIRATION_SOURCE_INVALID",
      );

      return result.rows[0]!.expired;
    });

    if (expired) {
      return;
    }

    await pause(200);
  }

  throw new Error("D2_EXPIRATION_DEADLINE");
}

// ======================================================
// ESCENARIOS HTTP
// ======================================================

export async function runScenarios(
  server: Server,
  f: Fixtures,
  tokens: ReadonlyMap<string, string>,
  log: Journal,
  allowedReads: Set<string>,
  nonce: string,
): Promise<ScenarioEvidence> {
  const studentToken = tokens.get(f.student.id);
  const secondToken = tokens.get(f.secondStudent.id);

  ensure(
    studentToken && secondToken && studentToken !== secondToken,
    "D2_SESSION_TOKENS_INVALID",
  );

  const assessment = (label: AssessmentFixture["label"]) => {
    const item = f.assessments.find((a) => a.label === label);

    ensure(item, "D2_SCENARIO_FIXTURE_MISSING");

    return item;
  };

  const post = (a: AssessmentFixture, requestId: string) =>
    request(server)
      .post(`/api/v1/assessments/${a.id}/attempts`)
      .set("X-Official-D2-Run", nonce)
      .set("Origin", "http://localhost:3000")
      .set("Cookie", `${SESSION_COOKIE_NAME}=${studentToken}`)
      .send({ requestId })
      .timeout({
        response: 15000,
        deadline: 20000,
      });

  const get = (id: string, token: string | null = studentToken) => {
    const call = request(server)
      .get(`/api/v1/assessment-attempts/${id}`)
      .set("X-Official-D2-Run", nonce);

    if (token !== null) {
      call.set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);
    }

    return call.timeout({
      response: 15000,
      deadline: 20000,
    });
  };

  // ----------------------------------------------------
  // VENCIMIENTO: iniciar antes de que cierre su ventana.
  // ----------------------------------------------------

  log.save("d2-before-expiration-start");

  const expiration = assessment("expiration");

  const expRow = await verifyCreated(
    await post(expiration, expiration.requestIds[0]!),
    f,
    expiration,
    allowedReads,
  );

  // ----------------------------------------------------
  // 1. INICIO NORMAL
  // ----------------------------------------------------

  log.save("d2-before-basic-start");

  const basic = assessment("basic");

  const basicRow = await verifyCreated(
    await post(basic, basic.requestIds[0]!),
    f,
    basic,
    allowedReads,
  );

  // ----------------------------------------------------
  // 2. CONSULTA PROPIA Y ORDEN DETERMINISTA
  // ----------------------------------------------------

  const beforeRead = await snapshot();

  const firstDetail = await get(basicRow.id);
  const secondDetail = await get(basicRow.id);

  verifyStatus(firstDetail, 200);
  verifyStatus(secondDetail, 200);

  ensure(
    firstDetail.body.success === true && secondDetail.body.success === true,
    "D2_DETAIL_ENVELOPE",
  );

  const detail = firstDetail.body.data as AttemptDetailDataDto;

  const repeated = secondDetail.body.data as AttemptDetailDataDto;

  ensure(
    detail.attempt.id === basicRow.id &&
      detail.attempt.state === "OPEN" &&
      detail.attempt.contentStatus === "RESOLVABLE" &&
      detail.attempt.canResume === true &&
      detail.questions?.length === 1 &&
      Array.isArray(detail.responses) &&
      detail.responses.length === 0,
    "D2_DETAIL_CONTENT",
  );

  const question = detail.questions[0]!;

  ensure(
    question.id === basic.questionId &&
      question.type === "MULTIPLE_CHOICE" &&
      question.prompt === "D2 synthetic Kaqchikel question" &&
      question.options.length === 2 &&
      question.options[0]?.key === "c1" &&
      question.options[1]?.key === "c2" &&
      JSON.stringify(question.options.map((o) => o.label).sort()) ===
        JSON.stringify(["Matyöx", "Ütz"].sort()) &&
      JSON.stringify(detail.questions) === JSON.stringify(repeated.questions),
    "D2_DETERMINISTIC_PROJECTION",
  );

  verifyPrivateProjection(firstDetail, basic);
  verifyPrivateProjection(secondDetail, basic);

  ensure(
    sameInventory(beforeRead, await snapshot()),
    "D2_GET_CHANGED_DATABASE",
  );

  // ----------------------------------------------------
  // 3 Y 4. REPLAY Y CONFLICTO DE INTENTO ABIERTO
  // ----------------------------------------------------

  log.save("d2-before-idempotency");

  const beforeReplay = await snapshot();

  const replay = startData(await post(basic, basic.requestIds[0]!), "REPLAYED");

  ensure(
    replay.attempt.id === basicRow.id && replay.attempt.revision === 1,
    "D2_REPLAY_IDENTITY",
  );

  const conflict = await post(basic, basic.requestIds[1]!);

  verifyError(conflict, 409, "ATTEMPT_ALREADY_OPEN");

  ensure(
    conflict.body.error?.details?.attemptId === basicRow.id,
    "D2_OPEN_CONFLICT_IDENTITY",
  );

  ensure(
    sameInventory(beforeReplay, await snapshot()),
    "D2_REPLAY_OR_CONFLICT_CHANGED_DATABASE",
  );

  // ----------------------------------------------------
  // 5. CONCURRENCIA CON LA MISMA CLAVE
  // ----------------------------------------------------

  log.save("d2-before-same-request-race");

  const same = assessment("sameRequestRace");

  const sameRace = await coordinatedRace(
    same,
    () => post(same, same.requestIds[0]!),
    () => post(same, same.requestIds[0]!),
  );

  const createdSame = sameRace.find((r) => r.status === 201);

  const replayedSame = sameRace.find((r) => r.status === 200);

  ensure(createdSame && replayedSame, "D2_SAME_RACE_OUTCOMES");

  const sameRow = await verifyCreated(createdSame, f, same, allowedReads);

  ensure(
    startData(replayedSame, "REPLAYED").attempt.id === sameRow.id,
    "D2_SAME_RACE_IDENTITY",
  );

  // ----------------------------------------------------
  // 6. CONCURRENCIA CON CLAVES DIFERENTES
  // ----------------------------------------------------

  log.save("d2-before-different-request-race");

  const different = assessment("differentRequestRace");

  const differentRace = await coordinatedRace(
    different,
    () => post(different, different.requestIds[0]!),
    () => post(different, different.requestIds[1]!),
  );

  const createdDifferent = differentRace.find((r) => r.status === 201);

  const conflictDifferent = differentRace.find((r) => r.status === 409);

  ensure(createdDifferent && conflictDifferent, "D2_DIFFERENT_RACE_OUTCOMES");

  const differentRow = await verifyCreated(
    createdDifferent,
    f,
    different,
    allowedReads,
  );

  verifyError(conflictDifferent, 409, "ATTEMPT_ALREADY_OPEN");

  ensure(
    conflictDifferent.body.error?.details?.attemptId === differentRow.id,
    "D2_DIFFERENT_RACE_IDENTITY",
  );

  // ----------------------------------------------------
  // 7 Y 8. AUTORIZACION
  // ----------------------------------------------------

  log.save("d2-before-authorization-scenarios");

  const beforeDenied = await snapshot();

  verifyError(
    await get(basicRow.id, secondToken),
    404,
    "ASSESSMENT_ATTEMPT_NOT_FOUND",
  );

  verifyError(await get(basicRow.id, null), 401, "AUTHENTICATION_REQUIRED");

  ensure(
    sameInventory(beforeDenied, await snapshot()),
    "D2_DENIED_REQUEST_CHANGED_DATABASE",
  );

  // ----------------------------------------------------
  // 9. MATERIALIZAR VENCIMIENTO
  // ----------------------------------------------------

  log.save("d2-before-expiration-materialization");

  await waitForExpiration(expRow.id);

  const beforeExpiryRead = await snapshot();

  const expiredRead = await get(expRow.id);

  verifyStatus(expiredRead, 200);

  const expiredData = expiredRead.body.data as AttemptDetailDataDto;

  ensure(
    expiredRead.body.success === true &&
      expiredData.attempt.state === "OPEN" &&
      expiredData.attempt.effectiveState === "EXPIRED" &&
      expiredData.attempt.contentStatus === "CLOSED" &&
      expiredData.attempt.canResume === false &&
      expiredData.questions === null &&
      expiredData.responses === null,
    "D2_EFFECTIVE_EXPIRATION",
  );

  ensure(
    sameInventory(beforeExpiryRead, await snapshot()),
    "D2_EXPIRED_GET_CHANGED_DATABASE",
  );

  verifyError(
    await post(expiration, expiration.requestIds[1]!),
    409,
    "ASSESSMENT_CLOSED",
  );

  const expiredRows = await readAttempts(expiration);

  ensure(
    expiredRows.length === 1 &&
      expiredRows[0]?.id === expRow.id &&
      expiredRows[0]?.state === "EXPIRED" &&
      expiredRows[0]?.revision === 2,
    "D2_EXPIRATION_COMMIT_MISSING",
  );

  // ----------------------------------------------------
  // 10. ROLLBACK DESPUES DEL INSERT
  // ----------------------------------------------------

  log.save("d2-before-rollback");

  const rollback = assessment("rollback");

  const beforeRollback = await snapshot();

  const probe: Extract<AttemptProbe, { kind: "rollback" }> = {
    kind: "rollback",

    assessmentId: rollback.id,

    enrollmentId: f.enrollments[0]!.id,

    versionId: rollback.versionId,

    requestId: rollback.requestIds[0]!,

    reached: false,
  };

  ensure(transactionProbe.active === null, "D2_ROLLBACK_PROBE_BUSY");

  transactionProbe.active = probe;

  try {
    verifyError(
      await post(rollback, probe.requestId),
      500,
      "ASSESSMENT_ATTEMPT_START_FAILED",
    );
  } finally {
    transactionProbe.active = null;
  }

  ensure(
    probe.reached &&
      (await readAttempts(rollback)).length === 0 &&
      sameInventory(beforeRollback, await snapshot()),
    "D2_ROLLBACK_NOT_VERIFIED",
  );

  log.save("d2-http-scenarios-complete");

  return {
    rollback: true,
    raceVerified: true,
  };
}
