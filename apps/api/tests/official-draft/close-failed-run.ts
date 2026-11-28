import { resolve } from "node:path";
import { Client } from "pg";
import {
  readConfig,
  verifyDestination,
  assertIdentity,
} from "../official-support/isolation.js";
import {
  closeFailedRun,
  closeAuthorization,
  failedRun,
  validEvidence,
} from "./reconciliation.js";
import { revalidateFailedRun } from "./reconciliation-readonly.js";
import { withExclusiveMaintenance } from "./maintenance.js";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

const root = resolve(".cache", "official-draft");

async function assertNoActiveExecution(): Promise<void> {
  const url = readConfig({
    ...process.env,
    NODE_ENV: "test",
    OFFICIAL_TEST_ENV: "disposable-development",
  });

  await verifyDestination(url);

  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    options:
      "-c default_transaction_read_only=on " + "-c statement_timeout=10000",
  });

  try {
    await client.connect();

    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const identity = (
      await client.query(`
      SELECT
        current_database() AS database,
        current_user AS username,
        session_user,
        host(inet_server_addr()) AS address,
        inet_server_port() AS port,
        current_setting('server_version_num') AS version,
        current_setting('transaction_read_only') AS read_only,
        pg_is_in_recovery() AS recovery,
        EXISTS (
          SELECT 1
          FROM pg_roles r
          WHERE pg_has_role(current_user, r.oid, 'MEMBER')
            AND (
              r.rolsuper
              OR r.rolcreaterole
              OR r.rolcreatedb
              OR r.rolreplication
              OR r.rolbypassrls
            )
        ) AS unsafe_role
    `)
    ).rows[0];

    assertIdentity(identity);

    if (identity.read_only !== "on") {
      throw new Error("B3_CLOSE_NOT_READ_ONLY");
    }

    const connections = await client.query(`
      SELECT count(*)::integer AS total
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND backend_type = 'client backend'
    `);

    if (connections.rows[0]?.total !== 0) {
      throw new Error("B3_CLOSE_OTHER_CONNECTIONS_EXIST");
    }

    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }
}

async function checkOnly(): Promise<void> {
  await withExclusiveMaintenance(root, async () => {
    const manifestPath = resolve(root, failedRun, "manifest.json");

    const lockPath = resolve(root, "active-run.lock");

    const raw = readFileSync(manifestPath, "utf8");
    const originalLock = readFileSync(lockPath, "utf8");
    const manifest = JSON.parse(raw);

    if (
      manifest.runId !== failedRun ||
      manifest.phase !== "manual-reconciliation-required" ||
      manifest.credentialsDisabled !== true ||
      originalLock.trim() !== failedRun ||
      existsSync(resolve(root, "closure-in-progress"))
    ) {
      throw new Error("B3_UNEXPECTED_CLOSURE_STATE");
    }

    await assertNoActiveExecution();

    const hash = createHash("sha256").update(raw).digest("hex");

    const evidence = await revalidateFailedRun(root, hash);

    await assertNoActiveExecution();

    const result = {
      mode: "check-only",
      maintenanceLockAcquired: true,
      noOtherConnectionsObserved: true,
      ...evidence,
      evidenceValid: validEvidence(evidence, hash),
      manifestUnchanged: readFileSync(manifestPath, "utf8") === raw,
      lockUnchanged: readFileSync(lockPath, "utf8") === originalLock,
      closurePerformed: false,
    };

    console.log(JSON.stringify(result, null, 2));

    if (
      !result.evidenceValid ||
      !result.manifestUnchanged ||
      !result.lockUnchanged
    ) {
      throw new Error("B3_PREFLIGHT_FAILED");
    }
  });
}

async function main(): Promise<void> {
  const mode = process.argv[2];

  if (mode === "--check-only") {
    await checkOnly();
    return;
  }

  if (mode !== "--close") {
    throw new Error("B3_EXPLICIT_MODE_REQUIRED");
  }
  const authorization = process.env.OFFICIAL_B3_CLOSE_AUTHORIZATION;

  if (authorization !== closeAuthorization) {
    throw new Error("B3_CLOSE_NOT_AUTHORIZED");
  }

  await closeFailedRun(root, authorization, {
    withExclusiveMaintenance: (work) => withExclusiveMaintenance(root, work),

    assertNoActiveExecution,

    revalidateReadOnly: (hash) => revalidateFailedRun(root, hash),
  });

  console.log(
    JSON.stringify(
      {
        phase: "failed-reconciled-and-retained",
        originalManifestPreserved: true,
        closureCompleted: true,
      },
      null,
      2,
    ),
  );
}

main().catch(() => {
  console.error("B3_CLOSURE_FAILED_REVIEW_STATE_NO_RETRY");

  process.exitCode = 1;
});
