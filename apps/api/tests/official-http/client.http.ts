import { expect, it } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { prisma } from "../../src/lib/prisma.js";
import { assertIdentity, type Identity } from "../official-support/isolation.js";

// The dedicated setup completes its pg preflight before this module imports Prisma.
const readers: [string, (tx: Prisma.TransactionClient) => Promise<unknown>][] = [
  ["Assessment", tx => tx.assessment.findFirst({ select: { id: true } })],
  ["AssessmentVersion", tx => tx.assessmentVersion.findFirst({ select: { id: true } })],
  ["AssessmentQuestion", tx => tx.assessmentQuestion.findFirst({ select: { id: true } })],
  ["AssessmentOption", tx => tx.assessmentOption.findFirst({ select: { id: true } })],
  ["AssessmentMatchingPair", tx => tx.assessmentMatchingPair.findFirst({ select: { id: true } })],
  ["AssessmentAttempt", tx => tx.assessmentAttempt.findFirst({ select: { id: true } })],
  ["AssessmentResponse", tx => tx.assessmentResponse.findFirst({ select: { attemptId: true, questionId: true } })],
  ["AssessmentSubmission", tx => tx.assessmentSubmission.findFirst({ select: { attemptId: true } })],
  ["AssessmentItemResult", tx => tx.assessmentItemResult.findFirst({ select: { attemptId: true, questionId: true } })],
  ["AssessmentGradeReview", tx => tx.assessmentGradeReview.findFirst({ select: { id: true } })],
];

it.each(readers)("reads %s with Prisma on the verified READ ONLY connection", async (_model, read) => {
  let phase = "transaction";
  try {
    await prisma.$transaction(async tx => {
      // First statement; transaction settings only, never DML or DDL.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      phase = "connection identity and read-only setting";
      const identities = await tx.$queryRaw<(Identity & { read_only: string; backend: number })[]>`
        SELECT current_database() AS database, current_user AS username,
          session_user, host(inet_server_addr()) AS address, inet_server_port() AS port,
          current_setting('server_version_num') AS version, pg_is_in_recovery() AS recovery,
          current_setting('transaction_read_only') AS read_only, pg_backend_pid() AS backend,
          EXISTS (SELECT 1 FROM pg_roles r
            WHERE pg_has_role(current_user, r.oid, 'MEMBER')
            AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
          ) AS unsafe_role
      `;
      expect(identities.length).toBe(1);
      const identity = identities[0];
      assertIdentity(identity);
      expect(identity?.read_only).toBe("on");

      phase = "migration checksum";
      const migrations = await tx.$queryRaw<{ checksum: string }[]>`
        SELECT checksum FROM "_prisma_migrations"
        WHERE migration_name = '20261119090000_add_official_assessments'
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL
      `;
      expect(migrations.length).toBe(1);
      expect(migrations[0]?.checksum ===
        "c1b9c3218d1481cd4cd162b852b874b37261e1652a9c02ced5013f72f25e13bc").toBe(true);

      phase = "model SELECT";
      const row = await read(tx); // Rejected queries fail; they never become null.
      // null means a successful SELECT on an empty table. Do not print record IDs.
      expect(row === null || (typeof row === "object" && row !== undefined)).toBe(true);

      phase = "final connection and read-only check";
      const final = await tx.$queryRaw<{ read_only: string; backend: number }[]>`
        SELECT current_setting('transaction_read_only') AS read_only, pg_backend_pid() AS backend
      `;
      expect(final[0]?.read_only).toBe("on");
      expect(final[0]?.backend === identity?.backend).toBe(true);
    }, { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 20000 });
  } catch {
    // Fail without leaking driver diagnostics, credentials or row data.
    throw new Error("OFFICIAL_READ_FAILED: " + phase);
  }
}, 30000);

