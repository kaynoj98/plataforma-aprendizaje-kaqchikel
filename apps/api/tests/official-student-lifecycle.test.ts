import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Journal } from "./official-draft/plan.js";
const io = vi.hoisted(() => ({ observe: vi.fn(), inventory: vi.fn(), runId: "" }));
vi.mock("./official-student/authorization.js", () => ({
  authorizeRun: () => ({ runId: io.runId, url: "not-a-connection" }),
}));
vi.mock("./official-student/database.js", () => ({ observe: io.observe, inventory: io.inventory }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
import { withStudentRun, evidence } from "./official-student/execution.js";
import { makeFixtures, type Fixtures } from "./official-student/fixtures.js";
let directory: string, root: string, rows: Fixtures | undefined, committed: boolean, changedHistory: boolean;
beforeEach(() => {
  vi.resetAllMocks(); io.runId = randomUUID();
  directory = mkdtempSync(join(tmpdir(), "kaq-d1-")); root = join(directory, "journal");
  committed = false; changedHistory = false;
  io.observe.mockImplementation(work => work({}));
  io.inventory.mockImplementation((_client, owned) => Object.fromEntries(
    Object.keys(rows!.owned).sort().map(table => [table, {
      count: 2 + (!owned && committed ? rows!.owned[table]!.length : 0),
      hash: owned && committed && changedHistory ? "unexpected" : "historical",
    }]),
  ));
});
afterEach(() => {
  const resolved = resolve(directory), prefix = resolve(tmpdir()) + "\\";
  if (!resolved.startsWith(prefix) || !resolved.includes("kaq-d1-")) throw new Error("Unsafe temp cleanup");
  rmSync(resolved, { recursive: true });
});
const planned = (plan: Parameters<typeof makeFixtures>[0]) => (rows = makeFixtures(plan));
type Context = { fixtures: Fixtures; log: Journal };
const successWork = async ({ log }: Context) => {
  committed = true; log.save("d1-http-scenarios");
  evidence(log, "d1-http", { requests: 54 });
  evidence(log, "d1-read-only", { academicReads: 32, sameTransaction: true, isolation: "repeatable read" });
  evidence(log, "d1-academic-unchanged", { tables: 6, authRevocations: 3 });
};
const finish = async ({ log }: Context) => {
  log.state.credentialsDisabled = true;
  evidence(log, "d1-credentials-disabled", { users: 8, sessions: 10 });
};
const manifest = () => JSON.parse(readFileSync(join(root, io.runId, "manifest.json"), "utf8"));
describe("D1 lifecycle in temporary directories, mocked database only", () => {
  it("closes only with complete evidence and exact retained counts, without fake races/rollback", async () => {
    await withStudentRun(planned, successWork, finish, root);
    const log = manifest();
    expect(log.phase).toBe("retained-and-verified"); expect(log.persistence).toBe(true);
    expect(log.rollback).toBe(false); expect(log.raceVerified).not.toBe(true);
    expect(existsSync(join(root, "active-run.lock"))).toBe(false);
    expect(existsSync(root + ".maintenance.lock")).toBe(false);
  });
  it.each(["preparation", "scenario"])("retains original %s phase and finalizes after failure", async stage => {
    const finalize = vi.fn(finish);
    await expect(withStudentRun(planned, async ctx => {
      ctx.log.save("d1-" + stage); throw new Error("DO_NOT_LOG_SECRET");
    }, finalize, root)).rejects.toThrow("OFFICIAL_D1_FAILED_REVIEW_MANIFEST_NO_RETRY");
    expect(finalize).toHaveBeenCalledOnce();
    const log = manifest();
    expect(log.failure).toBe("D1_FAILED_WORK");
    expect(log.diagnostics).toContainEqual({ kind: "d1-failure", stage: "work", phase: "d1-" + stage });
    expect(JSON.stringify(log)).not.toContain("DO_NOT_LOG_SECRET");
    expect(log.final).toBeDefined(); expect(log.historyAfter).toEqual(log.baseline);
    expect(log.persistence).toBe(false);
    expect(existsSync(join(root, "active-run.lock"))).toBe(true);
  });
  it("retains both primary and secondary failures", async () => {
    await expect(withStudentRun(planned, async ctx => {
      ctx.log.save("d1-http-scenarios"); throw new Error("first");
    }, async () => { throw new Error("second"); }, root)).rejects.toThrow();
    const log = manifest();
    expect(log.failure).toBe("D1_FAILED_WORK");
    expect(log.diagnostics.filter((d: { kind: string }) => d.kind === "d1-failure").map((d: { stage: string }) => d.stage))
      .toEqual(["work", "finalization"]);
  });
  it("records finalization-only failure", async () => {
    await expect(withStudentRun(planned, successWork, async () => { throw new Error("secret"); }, root)).rejects.toThrow();
    expect(manifest().failure).toBe("D1_FAILED_FINALIZATION");
  });
  it("records an additional inventory failure without overwriting the original error", async () => {
    await expect(withStudentRun(planned, async ctx => {
      ctx.log.save("d1-preparing-fixtures");
      io.observe.mockRejectedValue(new Error("private driver diagnostic"));
      throw new Error("private work error");
    }, finish, root)).rejects.toThrow();
    const log = manifest();
    expect(log.failure).toBe("D1_FAILED_WORK");
    expect(log.diagnostics).toContainEqual({ kind: "d1-failure", stage: "failure-inventory" });
    expect(JSON.stringify(log)).not.toContain("private");
  });
  it.each(["d1-http", "d1-read-only", "d1-academic-unchanged", "d1-credentials-disabled"])("refuses missing %s", async kind => {
    await expect(withStudentRun(planned, successWork, async ctx => {
      await finish(ctx);
      ctx.log.state.diagnostics = ctx.log.state.diagnostics!.filter(d => Reflect.get(d, "kind") !== kind);
    }, root)).rejects.toThrow();
    expect(existsSync(join(root, "active-run.lock"))).toBe(true);
  });
  it.each(["detail", "credentials", "ownership", "fixtures", "history", "delta", "race"])("refuses invalid %s", async fault => {
    await expect(withStudentRun(planned, async ctx => {
      await successWork(ctx);
      if (fault === "ownership") ctx.log.state.owned.users!.push(randomUUID());
      if (fault === "fixtures") ctx.fixtures.owned.users!.push(randomUUID());
      if (fault === "history") changedHistory = true;
      if (fault === "delta") committed = false;
      if (fault === "race") ctx.log.state.raceVerified = true;
      if (fault === "detail") Reflect.set(ctx.log.state.diagnostics!.find(d => Reflect.get(d, "kind") === "d1-read-only")!, "sameTransaction", false);
    }, async ctx => {
      await finish(ctx);
      if (fault === "credentials") ctx.log.state.credentialsDisabled = false;
    }, root)).rejects.toThrow();
    expect(manifest().phase).toBe("d1-manual-reconciliation-required");
  });
  it("finalizes with reserved identities even when work mutates its fixture plan", async () => {
    let original: string | undefined;
    await expect(withStudentRun(planned, async ctx => {
      original = ctx.fixtures.users[0]!.id;
      ctx.fixtures.users[0]!.id = randomUUID();
      throw new Error("work failed");
    }, async ctx => { expect(ctx.fixtures.users[0]!.id).toBe(original); }, root)).rejects.toThrow();
  });
  it.each(["active-run.lock", "closure-in-progress"])("refuses pending %s before inventory", async lock => {
    mkdirSync(root); writeFileSync(join(root, lock), "synthetic lock");
    await expect(withStudentRun(planned, successWork, finish, root)).rejects.toThrow("D1_PENDING_EXECUTION");
    expect(io.observe).not.toHaveBeenCalled();
  });
  it("refuses a maintenance lock without deleting it", async () => {
    writeFileSync(root + ".maintenance.lock", "synthetic owner");
    await expect(withStudentRun(planned, successWork, finish, root)).rejects.toThrow();
    expect(readFileSync(root + ".maintenance.lock", "utf8")).toBe("synthetic owner");
  });
  it("refuses a reused run UUID after successful closure", async () => {
    await withStudentRun(planned, successWork, finish, root);
    await expect(withStudentRun(planned, successWork, finish, root)).rejects.toThrow("D1_RUN_ID_ALREADY_USED");
  });
  it("refuses an unreconciled prior manifest without touching it", async () => {
    const prior = join(root, randomUUID()); mkdirSync(prior, { recursive: true });
    const file = join(prior, "manifest.json"); const text = JSON.stringify({ phase: "failed" });
    writeFileSync(file, text);
    await expect(withStudentRun(planned, successWork, finish, root)).rejects.toThrow();
    expect(readFileSync(file, "utf8")).toBe(text); expect(io.observe).not.toHaveBeenCalled();
  });
});
