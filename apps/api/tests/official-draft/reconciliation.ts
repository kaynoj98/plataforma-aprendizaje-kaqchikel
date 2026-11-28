import { createHash } from "node:crypto";
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export const failedRun = "3b61a3ce-30b7-4354-9af5-7b4a5b4f1ba4";
export const closeAuthorization = "CLOSE_B3_FAILED_RECONCILED_AND_RETAINED:" + failedRun;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export type ReadOnlyEvidence = {
  runId: string; manifestSha256: string; identityAndChecksum: boolean; readOnly: boolean;
  allPreexistingRowsUnchanged: boolean; tablesChecked: number; identifiedNewRows: number;
  disabledUsers: number; revokedSessions: number; exactExpectedState: boolean;
};
export function validEvidence(e: ReadOnlyEvidence, hash: string) {
  return e.runId === failedRun && e.manifestSha256 === hash && e.identityAndChecksum === true &&
    e.readOnly === true && e.allPreexistingRowsUnchanged === true && e.tablesChecked === 38 &&
    e.identifiedNewRows === 17 && e.disabledUsers === 1 && e.revokedSessions === 2 && e.exactExpectedState === true;
}
export function reconciledReceipt(dir: string): boolean {
  try {
    const receipt = JSON.parse(readFileSync(resolve(dir, "reconciliation.json"), "utf8"));
    const raw = readFileSync(resolve(dir, "manifest.json"), "utf8");
    const original = readFileSync(resolve(dir, "manifest.original.json"), "utf8");
    return receipt.phase === "failed-reconciled-and-retained" &&
      receipt.runId === failedRun && receipt.originalSha256 === sha(raw) && original === raw &&
      JSON.parse(raw).runId === failedRun && validEvidence(receipt.evidence, sha(raw));
  } catch { return false; }
}

// Intentionally no CLI or default adapters. A reviewed maintenance lease and fresh
// READ ONLY audit are mandatory; booleans from an old report cannot invoke this alone.
export async function closeFailedRun(root: string, authorization: string, hooks: {
  withExclusiveMaintenance: (work: () => Promise<void>) => Promise<void>;
  assertNoActiveExecution: () => Promise<void>;
  revalidateReadOnly: (manifestSha256: string) => Promise<ReadOnlyEvidence>;
}) {
  if (authorization !== closeAuthorization) throw new Error("B3_CLOSE_NOT_AUTHORIZED");
  await hooks.withExclusiveMaintenance(async () => {
    await hooks.assertNoActiveExecution();
    const dir = resolve(root, failedRun), lock = resolve(root, "active-run.lock");
    const manifest = resolve(dir, "manifest.json");
    const raw = readFileSync(manifest, "utf8"), hash = sha(raw);
    const m = JSON.parse(raw);
    if (m.runId !== failedRun || m.phase !== "manual-reconciliation-required" ||
      readFileSync(lock, "utf8").trim() !== failedRun) throw new Error("B3_CLOSE_STATE_MISMATCH");
    // Directory reservation fails closed and also blocks new journals during closure.
    const guard = resolve(root, "closure-in-progress");
    mkdirSync(guard);
    const evidence = await hooks.revalidateReadOnly(hash);
    if (!validEvidence(evidence, hash)) throw new Error("B3_CLOSE_READ_ONLY_REVALIDATION_FAILED");
    await hooks.assertNoActiveExecution();
    if (readFileSync(manifest, "utf8") !== raw || readFileSync(lock, "utf8").trim() !== failedRun)
      throw new Error("B3_CLOSE_EVIDENCE_CHANGED");
    if (existsSync(resolve(dir, "reconciliation.json"))) throw new Error("B3_CLOSE_ALREADY_RECORDED");
    copyFileSync(manifest, resolve(dir, "manifest.original.json"), constants.COPYFILE_EXCL);
    // Serialize explicit fields only: adapters cannot leak raw queries or sensitive extra properties.
    writeFileSync(resolve(dir, "reconciliation.json"), JSON.stringify({
      runId: failedRun, phase: "failed-reconciled-and-retained", originalSha256: hash,
      cause: "DUPLICATE_QUESTION_POSITION_IN_REPLACEMENT_FIXTURE",
      closedAt: new Date().toISOString(),
      evidence: {
        runId: evidence.runId, manifestSha256: hash, identityAndChecksum: true, readOnly: true,
        allPreexistingRowsUnchanged: true, tablesChecked: 38, identifiedNewRows: 17,
        disabledUsers: 1, revokedSessions: 2, exactExpectedState: true,
      },
    }, null, 2), { flag: "wx", mode: 0o600 });
    // Keep lock bytes as evidence; no academic data or original manifest are changed.
    copyFileSync(lock, resolve(dir, "active-run.lock.original"), constants.COPYFILE_EXCL);
    unlinkSync(lock);
    // Empty, known directory only; never recursive cleanup.
    const { rmdirSync } = await import("node:fs");
    rmdirSync(guard);
  });
}
