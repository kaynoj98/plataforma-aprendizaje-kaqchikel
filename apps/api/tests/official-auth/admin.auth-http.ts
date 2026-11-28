import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeAll, afterAll, afterEach, expect, it, vi } from "vitest";
import { prisma } from "../../src/lib/prisma.js";
import { hashToken } from "../../src/utils/token.js";
import { createAdminAssessmentRouter } from "../../src/modules/assessments/assessment.routes.js";
import { authorizeRun } from "./authorization.js";
import { makePlan } from "./plan.js";
import { checked, journal, prepare, recordLogin, verifyAndClean, type Journal } from "./fixtures.js";

let server: Server | undefined;
let disabled: Server | undefined;
let log: Journal | undefined;
let plan: ReturnType<typeof makePlan>;
const agents = new Map<string, ReturnType<typeof request.agent>>();
let paths: string[];
let failed = false;
let ready = false;
let errorLog: ReturnType<typeof vi.spyOn> | undefined;
const courseId = "3626434a-1d72-42ee-850e-40c781d56fd9";

async function listen(app: express.Express) {
  const instance = createServer(app);
  instance.listen(0, "127.0.0.1");
  await once(instance, "listening");
  return instance;
}
const cookie = (token: string) => "kaqchikel_session=" + token;
async function safe(body: () => Promise<void>) {
  try { await body(); } catch { failed = true; throw new Error("OFFICIAL_AUTH_CASE_FAILED_SEE_CASE_NAME"); }
}
beforeAll(async () => {
  try {
    const { runId } = authorizeRun(process.env);
    plan = makePlan(runId);
    // Real auth/repository/prisma: no mocks. Sanitize unexpected production error logs.
    errorLog = vi.spyOn(console, "error").mockImplementation(() => { failed = true; });
    await checked(true, async tx => {
      const course = await tx.course.findFirst({
        where: { id: courseId, slug: courseId, title: "Ensayo", deletedAt: null }, select: { id: true },
      });
      const assessment = await tx.assessment.findFirst({
        where: { courseId }, select: { id: true }, orderBy: { id: "asc" },
      });
      if (!course || !assessment) throw new Error("fixtures unavailable");
      paths = ["/api/v1/admin/courses/" + courseId + "/assessments",
        "/api/v1/admin/assessments/" + assessment.id];
    });
    log = journal(plan);
    await prepare(plan, log);
    const { app } = await import("../../src/app.js");
    const guarded = express();
    guarded.use(express.json({ limit: "16kb" }));
    guarded.use((req, res, next) => {
      // Only our six exact account emails can reach the existing login endpoint.
      const login = req.method === "POST" && req.path === "/api/v1/auth/login" &&
        plan.users.some(user => user.email === req.body?.email);
      const query = req.method === "GET" && paths.includes(req.path);
      if (!login && !query) { res.sendStatus(405); return; }
      next();
    });
    guarded.use(app);
    server = await listen(guarded);
    const off = express();
    off.use("/api/v1/admin", createAdminAssessmentRouter({ ...process.env, OFFICIAL_ASSESSMENTS_ENABLED: undefined }));
    off.use((_req, res) => { res.sendStatus(404); });
    disabled = await listen(off);
    for (const user of plan.users.filter(user => user.status === "ACTIVE")) {
      const agent = request.agent(server);
      const result = await agent.post("/api/v1/auth/login").send({ email: user.email, password: user.password });
      expect(result.status === 200 && result.body.success === true).toBe(true);
      const raw = result.headers["set-cookie"];
      const values = Array.isArray(raw) ? raw : [raw];
      const header = values.find(value => typeof value === "string" && value.startsWith("kaqchikel_session="));
      if (!header) throw new Error("missing cookie");
      expect(/; HttpOnly/i.test(header) && /; SameSite=Lax/i.test(header) &&
        /; Path=\//i.test(header) && /; Expires=/i.test(header) && !/; Secure/i.test(header)).toBe(true);
      const token = header.split(";")[0]!.slice("kaqchikel_session=".length);
      expect(!JSON.stringify(result.body).includes(token) && !JSON.stringify(result.body).includes(user.password)).toBe(true);
      expect(!JSON.stringify(result.body).includes("passwordHash") &&
        !JSON.stringify(result.body).includes("sessionToken")).toBe(true);
      await recordLogin(plan, log, user.id, token);
      agents.set(user.label, agent);
    }
    ready = true;
  } catch {
    failed = true;
    if (log) { log.state.phase = "setup-failed-review-required"; log.save(); }
    throw new Error("OFFICIAL_AUTH_SETUP_FAILED_NO_AUTOMATIC_CLEANUP");
  }
}, 60000);

afterEach(context => { if (context.task.result?.state === "fail") failed = true; });
afterAll(async () => {
  try {
    for (const instance of [server, disabled]) {
      if (instance?.listening) await new Promise<void>((resolve, reject) =>
        instance.close(error => error ? reject(error) : resolve()));
    }
    if (ready && !failed && log) await verifyAndClean(plan, log);
    else if (log) { log.state.phase = "interrupted-or-failed-review-required"; log.save(); }
  } catch {
    if (log) { log.state.phase = "verification-or-cleanup-failed-review-required"; log.save(); }
    throw new Error("OFFICIAL_AUTH_CLEANUP_STOPPED_REVIEW_MANIFEST");
  } finally {
    await prisma.$disconnect();
    errorLog?.mockRestore();
    agents.clear();
  }
}, 60000);

it.each([["admin", 200], ["user", 403], ["teacher", 403]] as const)(
  "real login %s and both administrative GETs return %s", (label, status) => safe(async () => {
    const agent = agents.get(label);
    if (!agent) throw new Error("missing agent");
    for (const path of paths) expect((await agent.get(path)).status).toBe(status);
  }));
it("missing cookie returns 401 on both GETs", () => safe(async () => {
  for (const path of paths) expect((await request(server!).get(path)).status).toBe(401);
}));
it("unknown token returns 401 on both GETs", () => safe(async () => {
  const token = randomBytes(32).toString("hex");
  expect(await checked(true, tx => tx.session.count({ where: { tokenHash: hashToken(token) } }))).toBe(0);
  for (const path of paths) expect((await request(server!).get(path).set("Cookie", cookie(token))).status).toBe(401);
}));
it.each(["expired", "revoked"])("%s session returns 401 without changing the row", label => safe(async () => {
  const session = plan.sessions.find(value => value.label === label)!;
  const before = await checked(true, tx => tx.session.findUnique({
    where: { id: session.id }, select: { expiresAt: true, revokedAt: true, lastUsedAt: true },
  }));
  expect(before !== null).toBe(true);
  for (const path of paths) expect((await request(server!).get(path).set("Cookie", cookie(session.token))).status).toBe(401);
  const after = await checked(true, tx => tx.session.findUnique({
    where: { id: session.id }, select: { expiresAt: true, revokedAt: true, lastUsedAt: true },
  }));
  expect(JSON.stringify(before) === JSON.stringify(after)).toBe(true);
}));
it.each(["pending", "blocked", "disabled"])("%s account is denied and its own session revoked", label => safe(async () => {
  const user = plan.users.find(value => value.label === label)!;
  const session = plan.sessions.find(value => value.label === label)!;
  const login = await request(server!).post("/api/v1/auth/login").send({ email: user.email, password: user.password });
  expect(login.status).toBe(403);
  expect(login.headers["set-cookie"] === undefined).toBe(true);
  const before = await checked(true, tx => tx.session.findUnique({ where: { id: session.id }, select: { revokedAt: true } }));
  expect(before?.revokedAt === null).toBe(true);
  for (const path of paths) expect((await request(server!).get(path).set("Cookie", cookie(session.token))).status).toBe(401);
  const after = await checked(true, tx => tx.session.findUnique({ where: { id: session.id }, select: { revokedAt: true } }));
  expect(after?.revokedAt instanceof Date).toBe(true);
}));
it("official routes remain absent without the flag", () => safe(async () => {
  for (const path of paths) expect((await request(disabled!).get(path)).status).toBe(404);
}));

