import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import { it, vi } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { prisma } from "../../src/lib/prisma.js";
import { generateSecureToken } from "../../src/utils/token.js";
import {
  assertIdentity,
  type Identity,
} from "../official-support/isolation.js";
import { withOfficialExecutionBoundary } from "../official-support/execution-boundary.js";
import { withPreservedCleanup } from "../official-support/cleanup.js";
import { identitySql } from "./database.js";
import { withAttemptRun, AttemptWorkGate } from "./execution.js";
import { runScenarios, transactionProbe } from "./scenarios.js";

function ensure(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new Error(code);
  }
}

// ======================================================
// INSTRUMENTACION DE TRANSACCIONES REALES
// ======================================================

vi.mock(
  "../../src/lib/prisma.js",

  async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("../../src/lib/prisma.js")>();

    const real = actual.prisma;

    const originalTransaction = real.$transaction.bind(real);

    const dispatchTransaction = (...args: unknown[]) => {
      const probe = transactionProbe.active;

      if (!probe) {
        return Reflect.apply(originalTransaction, real, args);
      }

      const [callback, options] = args;

      ensure(
        typeof callback === "function" &&
          options !== null &&
          typeof options === "object" &&
          Reflect.get(options, "isolationLevel") === "ReadCommitted",
        "D2_PROBE_TRANSACTION_INVALID",
      );

      const work = callback as (
        tx: Prisma.TransactionClient,
      ) => Promise<unknown>;

      return originalTransaction(
        async (tx) => {
          // Confirmar la identidad del servidor dentro
          // de la transaccion realmente instrumentada.

          const identity =
            await tx.$queryRawUnsafe<(Identity & { read_only: string })[]>(
              identitySql,
            );

          assertIdentity(identity[0]);

          ensure(
            identity.length === 1 && identity[0]?.read_only === "off",
            "D2_PROBE_TRANSACTION_MODE",
          );

          // ===========================================
          // CONCURRENCIA
          // ===========================================

          if (probe.kind === "race") {
            const rows = await tx.$queryRaw<{ pid: number }[]>`
              SELECT pg_backend_pid() AS pid
            `;

            const pid = rows[0]?.pid;

            ensure(
              typeof pid === "number" && Number.isInteger(pid) && pid > 0,
              "D2_RACE_BACKEND_PID",
            );

            probe.pids.add(pid);

            // Ejecutar el callback de produccion real.
            return work(tx);
          }

          // ===========================================
          // ROLLBACK CONTROLADO
          // ===========================================

          await work(tx);

          const attempts = await tx.assessmentAttempt.findMany({
            where: {
              assessmentId: probe.assessmentId,
              enrollmentId: probe.enrollmentId,
              versionId: probe.versionId,
              requestId: probe.requestId,
            },

            select: {
              id: true,
              number: true,
              revision: true,
              state: true,
            },
          });

          ensure(
            attempts.length === 1 &&
              attempts[0]?.number === 1 &&
              attempts[0]?.revision === 1 &&
              attempts[0]?.state === "OPEN",
            "D2_ROLLBACK_INSERT_NOT_REACHED",
          );

          // Comprobar tambien las restricciones diferidas.
          await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");

          probe.reached = true;

          // Excepcion intencional antes del COMMIT.
          // Prisma debe revertir la transaccion real.

          throw new Error("D2_INTENTIONAL_PRECOMMIT_ROLLBACK");
        },

        options as {
          isolationLevel: "ReadCommitted";
        },
      );
    };

    return {
      ...actual,

      prisma: new Proxy(real, {
        get(target, property) {
          if (property === "$transaction") {
            return dispatchTransaction;
          }

          const value = Reflect.get(target, property, target);

          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
    };
  },
);

// ======================================================
// EJECUCION HTTP OFICIAL
// ======================================================

async function runAttemptHttpExecution() {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);

  await withAttemptRun(
    async (fixtures, tokens, log) => {
      const { app } = await import("../../src/app.js");

      const { authService } =
        await import("../../src/modules/auth/auth.service.js");

      const { assessmentAttemptService } =
        await import("../../src/modules/assessments/assessment.attempt-service.js");

      const gate = new AttemptWorkGate();

      const validateSession = authService.validateSession.bind(authService);

      const start = assessmentAttemptService.start.bind(
        assessmentAttemptService,
      );

      const detail = assessmentAttemptService.detail.bind(
        assessmentAttemptService,
      );

      vi.spyOn(authService, "validateSession").mockImplementation((token) =>
        gate.run(() => validateSession(token)),
      );

      vi.spyOn(assessmentAttemptService, "start").mockImplementation(
        (assessmentId, userId, requestId) =>
          gate.run(() => start(assessmentId, userId, requestId)),
      );

      vi.spyOn(assessmentAttemptService, "detail").mockImplementation(
        (attemptId, userId) => gate.run(() => detail(attemptId, userId)),
      );

      const guarded = express();

      const nonce = generateSecureToken();

      const allowedReads = new Set<string>();

      const allowedPosts = new Set(
        fixtures.assessments.map(
          (assessment) => `/api/v1/assessments/${assessment.id}/attempts`,
        ),
      );

      const detailPrefix = "/api/v1/assessment-attempts/";

      let acceptingRequests = true;

      // No exponer otras rutas de la aplicacion.
      // La cabecera adicional es exclusiva del
      // ejecutor sintetico y permanece en memoria.

      guarded.use((req, res, next) => {
        if (!acceptingRequests) {
          res.sendStatus(503);
          return;
        }

        if (req.get("X-Official-D2-Run") !== nonce) {
          res.sendStatus(403);
          return;
        }

        if (req.method === "POST" && allowedPosts.has(req.path)) {
          next();
          return;
        }

        if (
          req.method === "GET" &&
          req.path.startsWith(detailPrefix) &&
          allowedReads.has(req.path.slice(detailPrefix.length))
        ) {
          next();
          return;
        }

        res.sendStatus(405);
      });

      guarded.use(app);

      const server = createServer(guarded);

      return withPreservedCleanup(
        async () => {
          server.listen(0, "127.0.0.1");

          await once(server, "listening");

          return runScenarios(
            server,
            fixtures,
            tokens,
            log,
            allowedReads,
            nonce,
          );
        },

        async () => {
          acceptingRequests = false;

          // Cerrar inmediatamente la admision
          // de nuevas operaciones de servicio.
          const drained = gate.close();

          try {
            if (server.listening) {
              await new Promise<void>((resolve, reject) => {
                server.close((error) => {
                  if (error) {
                    reject(error);
                  } else {
                    resolve();
                  }
                });
              });
            }
          } finally {
            // Esperar las operaciones pendientes incluso
            // cuando el cierre del servidor falla.
            await drained;

            transactionProbe.active = null;

            allowedReads.clear();
          }
        },
      );
    },

    async () => {
      // Ejecutar la desconexion y restaurar la consola
      // incluso si una de las operaciones falla.

      await withPreservedCleanup(
        () => prisma.$disconnect(),

        () => {
          errors.mockRestore();
        },
      );
    },
  );
}

it("D2 real attempt start, retrieval, idempotency, concurrency, expiration and rollback", () =>
  withOfficialExecutionBoundary("D2", runAttemptHttpExecution));
