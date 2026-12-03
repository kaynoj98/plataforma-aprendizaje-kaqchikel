import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { withPreservedCleanup } from "../official-support/cleanup.js";

export async function withExclusiveMaintenance<T>(
  root: string,
  work: () => Promise<T>,
): Promise<T> {
  const directory = resolve(root);

  mkdirSync(directory, { recursive: true });

  const lease = directory + ".maintenance.lock";

  const owner = JSON.stringify({
    pid: process.pid,
    token: randomUUID(),
    acquiredAt: new Date().toISOString(),
  });

  writeFileSync(lease, owner, {
    flag: "wx",
    mode: 0o600,
  });

  return withPreservedCleanup(work, () => {
    if (readFileSync(lease, "utf8") !== owner) {
      throw new Error("B3_MAINTENANCE_OWNERSHIP_CHANGED");
    }

    unlinkSync(lease);
  });
}
