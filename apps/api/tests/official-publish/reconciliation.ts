import { createHash } from "node:crypto";

import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";

import { resolve } from "node:path";

import { withExclusiveMaintenance } from "../official-draft/maintenance.js";

export const failedRun = "3b9b7d5a-a5ba-4076-aec4-0c0137fe4298";

export const expectedManifestHash =
  "30b2f9da61c3257d29d64e3bb7ed2d7e2eef015acf9ac3a8ea61de2ddaa49689";

export const closeAuthorization =
  "CLOSE_C3_FAILED_RECONCILED_AND_RETAINED:" + failedRun;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export type ReadOnlyEvidence = {
  runId: string;
  manifestSha256: string;

  identityAndChecksum: boolean;
  readOnly: boolean;

  allPreexistingRowsUnchanged: boolean;
  tablesChecked: number;
  identifiedNewRows: number;

  disabledUsers: number;
  revokedSessions: number;

  exactExpectedState: boolean;
};

export function validEvidence(evidence: ReadOnlyEvidence, hash: string) {
  return (
    evidence.runId === failedRun &&
    hash === expectedManifestHash &&
    evidence.manifestSha256 === hash &&
    evidence.identityAndChecksum === true &&
    evidence.readOnly === true &&
    evidence.allPreexistingRowsUnchanged === true &&
    evidence.tablesChecked === 38 &&
    evidence.identifiedNewRows === 16 &&
    evidence.disabledUsers === 1 &&
    evidence.revokedSessions === 2 &&
    evidence.exactExpectedState === true
  );
}

export function reconciledPublicationReceipt(dir: string): boolean {
  try {
    const receipt = JSON.parse(
      readFileSync(resolve(dir, "reconciliation.json"), "utf8"),
    );

    const raw = readFileSync(resolve(dir, "manifest.json"), "utf8");

    const original = readFileSync(
      resolve(dir, "manifest.original.json"),
      "utf8",
    );

    const originalLock = readFileSync(
      resolve(dir, "active-run.lock.original"),
      "utf8",
    );

    const manifest = JSON.parse(raw);

    return (
      receipt.phase === "failed-reconciled-and-retained" &&
      receipt.runId === failedRun &&
      receipt.originalSha256 === sha(raw) &&
      original === raw &&
      originalLock.trim() === failedRun &&
      manifest.runId === failedRun &&
      manifest.phase === "c3-manual-reconciliation-required" &&
      validEvidence(receipt.evidence, sha(raw))
    );
  } catch {
    return false;
  }
}

export async function closeFailedPublicationRun(
  root: string,
  authorization: string,
  revalidateReadOnly: () => Promise<ReadOnlyEvidence>,
) {
  if (authorization !== closeAuthorization) {
    throw new Error("C3_CLOSE_NOT_AUTHORIZED");
  }

  await withExclusiveMaintenance(root, async () => {
    const dir = resolve(root, failedRun);

    const lock = resolve(root, "active-run.lock");

    const manifest = resolve(dir, "manifest.json");

    const guard = resolve(root, "closure-in-progress");

    const raw = readFileSync(manifest, "utf8");

    const hash = sha(raw);

    const state = JSON.parse(raw);

    if (
      hash !== expectedManifestHash ||
      state.runId !== failedRun ||
      state.phase !== "c3-manual-reconciliation-required" ||
      readFileSync(lock, "utf8").trim() !== failedRun ||
      !state.phases.includes("c3-server-closed") ||
      existsSync(guard) ||
      existsSync(resolve(root) + ".closure-in-progress")
    ) {
      throw new Error("C3_CLOSE_STATE_MISMATCH");
    }

    // Fresh database evidence is mandatory.

    const evidence = await revalidateReadOnly();

    if (!validEvidence(evidence, hash)) {
      throw new Error("C3_CLOSE_READ_ONLY_REVALIDATION_FAILED");
    }

    if (
      readFileSync(manifest, "utf8") !== raw ||
      readFileSync(lock, "utf8").trim() !== failedRun
    ) {
      throw new Error("C3_CLOSE_EVIDENCE_CHANGED");
    }

    for (const name of [
      "reconciliation.json",
      "manifest.original.json",
      "active-run.lock.original",
    ]) {
      if (existsSync(resolve(dir, name))) {
        throw new Error("C3_CLOSE_ALREADY_RECORDED");
      }
    }

    mkdirSync(guard);

    copyFileSync(
      manifest,
      resolve(dir, "manifest.original.json"),
      constants.COPYFILE_EXCL,
    );

    copyFileSync(
      lock,
      resolve(dir, "active-run.lock.original"),
      constants.COPYFILE_EXCL,
    );

    writeFileSync(
      resolve(dir, "reconciliation.json"),

      JSON.stringify(
        {
          runId: failedRun,

          phase: "failed-reconciled-and-retained",

          originalSha256: hash,

          cause: "C3_RACE_NOT_COORDINATED",

          secondaryFailure: "CREDENTIAL_FINALIZATION_FAILED",

          credentialsRecoveredSeparately: true,

          rootCauseConfirmed: false,

          closedAt: new Date().toISOString(),

          evidence: {
            runId: evidence.runId,
            manifestSha256: hash,

            identityAndChecksum: true,
            readOnly: true,

            allPreexistingRowsUnchanged: true,

            tablesChecked: 38,
            identifiedNewRows: 16,

            disabledUsers: 1,
            revokedSessions: 2,

            exactExpectedState: true,
          },
        },
        null,
        2,
      ),

      {
        flag: "wx",
        mode: 0o600,
      },
    );

    if (!reconciledPublicationReceipt(dir)) {
      throw new Error("C3_CLOSE_RECEIPT_VERIFICATION_FAILED");
    }

    unlinkSync(lock);

    rmdirSync(guard);
  });
}
