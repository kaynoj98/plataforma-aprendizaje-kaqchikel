import { randomBytes, randomUUID } from "node:crypto";
export function makePlan(runId: string) {
  const accounts = [
    ["admin", "ADMIN", "STUDENT", "ACTIVE"],
    ["user", "USER", "STUDENT", "ACTIVE"],
    ["teacher", "USER", "TEACHER", "ACTIVE"],
    ["pending", "USER", "STUDENT", "PENDING"],
    ["blocked", "USER", "STUDENT", "BLOCKED"],
    ["disabled", "USER", "STUDENT", "DISABLED"],
  ] as const;
  const users = accounts.map(([label, role, profileType, status]) => ({
    id: randomUUID(), label, role, profileType, status,
    email: "a22-" + runId + "-" + label + "@example.invalid",
    password: "Aa1!" + randomBytes(24).toString("hex"),
  }));
  const sessions = ["expired", "revoked", "pending", "blocked", "disabled"].map(label => ({
    id: randomUUID(), label, token: randomBytes(32).toString("hex"),
    userId: users.find(user => user.label === (["expired", "revoked"].includes(label) ? "admin" : label))!.id,
  }));
  return { runId, users, sessions };
}
export type Plan = ReturnType<typeof makePlan>;
export interface Inventory { [table: string]: { count: number; hash: string } }
export interface Manifest {
  runId: string; database: string; phase: string; userIds: string[]; sessionIds: string[];
  baseline?: Inventory;
}
export function manifestFor(plan: Plan): Manifest {
  return { runId: plan.runId, database: "kaqchikel_ensayo_20261119_72a1b2c3",
    phase: "planned", userIds: plan.users.map(user => user.id),
    sessionIds: plan.sessions.map(session => session.id) };
}
export function sameInventory(a: Inventory, b: Inventory): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function requireExactIds(actual: string[], expected: string[]) {
  if (actual.length !== expected.length || [...actual].sort().join(",") !== [...expected].sort().join(",")) {
    throw new Error("OFFICIAL_AUTH_UNEXPECTED_RECORDS_NO_CLEANUP");
  }
}

