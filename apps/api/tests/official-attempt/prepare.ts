import argon2 from "argon2";

import { generateSecureToken, hashToken } from "../../src/utils/token.js";

import type { Prisma } from "../../src/generated/prisma/client.js";

import type { Journal } from "../official-draft/plan.js";

import { checked } from "./database.js";

import type { Fixtures } from "./fixtures.js";

async function clock(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<{ now: Date }[]>`
    SELECT date_trunc(
      'milliseconds',
      clock_timestamp()
    ) AS now
  `;

  const now = rows[0]?.now;

  if (
    rows.length !== 1 ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("D2_FIXTURE_CLOCK_INVALID");
  }

  return now;
}

export async function prepare(
  f: Fixtures,

  log: Journal,

  onFixtureAttempt: () => void,
): Promise<Map<string, string>> {
  if (
    log.state.runId !== f.runId ||
    JSON.stringify(log.state.owned) !== JSON.stringify(f.owned)
  ) {
    throw new Error("D2_FIXTURE_PLAN_MISMATCH");
  }

  const tokens = new Map(
    f.sessions.map((session) => [session.userId, generateSecureToken()]),
  );

  try {
    const passwordHash = await argon2.hash(generateSecureToken(), {
      type: argon2.argon2id,
    });

    // Guardado obligatorio antes de escribir.
    log.save("d2-before-fixtures");

    // El consumidor podrá intentar finalizar las
    // credenciales incluso si el commit es ambiguo.
    onFixtureAttempt();

    await checked(async (tx) => {
      const now = await clock(tx);

      // =====================================
      // 1. USUARIOS
      // =====================================

      for (const user of f.users) {
        await tx.user.create({
          data: {
            id: user.id,
            email: user.email,

            firstName: "Synthetic D2",
            lastName: f.runId,

            role: user.role,
            profileType: user.profileType,

            status: "ACTIVE",
            passwordHash,

            emailVerifiedAt: now,
          },

          select: {
            id: true,
          },
        });
      }

      // =====================================
      // 2. SESIONES
      // =====================================

      for (const session of f.sessions) {
        const token = tokens.get(session.userId);

        if (!token) {
          throw new Error("D2_SESSION_TOKEN_MISSING");
        }

        await tx.session.create({
          data: {
            id: session.id,
            userId: session.userId,

            tokenHash: hashToken(token),

            userAgent: "official-d2:" + f.runId,

            expiresAt: new Date(now.getTime() + 3600000),
          },

          select: {
            id: true,
          },
        });
      }

      // =====================================
      // 3. CURSO Y NIVEL
      // =====================================

      await tx.course.create({
        data: {
          id: f.courseId,

          title: "D2 synthetic course",

          slug: "official-d2-" + f.runId,

          description: "Curso sintetico de integracion D2.",

          status: "PUBLISHED",

          createdById: f.administrator.id,
        },

        select: {
          id: true,
        },
      });

      await tx.courseLevel.create({
        data: {
          id: f.levelId,
          courseId: f.courseId,

          title: "D2 synthetic level",

          position: 0,
          status: "PUBLISHED",
        },

        select: {
          id: true,
        },
      });

      // =====================================
      // 4. UNIDADES
      // =====================================

      for (const assessment of f.assessments) {
        await tx.courseUnit.create({
          data: {
            id: assessment.unitId,
            levelId: f.levelId,

            title: "D2 " + assessment.label,

            position: assessment.position,
            status: "PUBLISHED",
          },

          select: {
            id: true,
          },
        });
      }

      // =====================================
      // 5. INSCRIPCIONES
      // =====================================

      for (const enrollment of f.enrollments) {
        await tx.enrollment.create({
          data: enrollment,

          select: {
            id: true,
          },
        });
      }

      // =====================================
      // 6. EVALUACIONES Y VERSIONES
      // =====================================

      // Preparar la evaluación de vencimiento
      // al final, usando un reloj SQL reciente.

      const ordered = [
        ...f.assessments.filter((a) => a.label !== "expiration"),

        ...f.assessments.filter((a) => a.label === "expiration"),
      ];

      for (const a of ordered) {
        await tx.assessment.create({
          data: {
            id: a.id,

            courseId: f.courseId,
            levelId: f.levelId,
            unitId: a.unitId,

            scope: "UNIT",
            retention: "HIGHEST",
            status: "DRAFT",

            authorId: f.administrator.id,
          },

          select: {
            id: true,
          },
        });

        const versionNow = await clock(tx);

        const closesAt = new Date(
          versionNow.getTime() + (a.label === "expiration" ? 30000 : 86400000),
        );

        await tx.assessmentVersion.create({
          data: {
            id: a.versionId,
            assessmentId: a.id,

            number: 1,

            title: "D2 " + a.label,

            instructions: "Selecciona una opcion.",

            algorithm: "official-v1",

            passMark: "70",
            maxAttempts: 2,

            opensAt: new Date(versionNow.getTime() - 86400000),

            closesAt,

            solutionPolicy: "NEVER",
          },

          select: {
            id: true,
          },
        });

        // ===================================
        // 7. PREGUNTAS
        // ===================================

        await tx.assessmentQuestion.create({
          data: {
            id: a.questionId,
            versionId: a.versionId,

            position: 0,

            type: "MULTIPLE_CHOICE",

            weight: "1",

            prompt: "D2 synthetic Kaqchikel question",

            feedback: "D2_PRIVATE_FEEDBACK",

            rubric: {
              correctOptionKey: a.optionIds[0],
            },
          },

          select: {
            id: true,
          },
        });

        // ===================================
        // 8. OPCIONES
        // ===================================

        const options = await tx.assessmentOption.createMany({
          data: a.optionIds.map((id, position) => ({
            id,

            questionId: a.questionId,

            position,

            label: position === 0 ? "Matyöx" : "Ütz",
          })),
        });

        if (options.count !== 2) {
          throw new Error("D2_FIXTURE_OPTION_COUNT");
        }

        // ===================================
        // 9. SELLAR Y PUBLICAR
        // ===================================

        await tx.assessmentVersion.update({
          where: {
            id: a.versionId,
          },

          data: {
            sealedAt: versionNow,
          },

          select: {
            id: true,
          },
        });

        await tx.assessment.update({
          where: {
            id: a.id,
          },

          data: {
            status: "PUBLISHED",

            publishedVersionId: a.versionId,

            revision: {
              increment: 1,
            },
          },

          select: {
            id: true,
          },
        });
      }
    });

    log.save("d2-fixtures-committed");

    return tokens;
  } catch (error) {
    tokens.clear();

    throw error;
  }
}
