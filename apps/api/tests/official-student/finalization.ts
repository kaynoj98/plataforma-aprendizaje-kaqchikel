import argon2 from "argon2";
import { generateSecureToken } from "../../src/utils/token.js";
import type { Journal } from "../official-draft/plan.js";
import { checked, observe } from "./database.js";
import { ensure, evidence } from "./execution.js";
import { validateFixtures, type Fixtures } from "./fixtures.js";

type UserOwner = { id: string; email: string; lastName: string };
type SessionOwner = { id: string; userId: string; userAgent: string | null };
export function assertCredentialOwnership(f: Fixtures, users: UserOwner[], sessions: SessionOwner[]) {
  ensure(new Set(users.map(u => u.id)).size === users.length &&
    new Set(sessions.map(s => s.id)).size === sessions.length, "D1_CREDENTIAL_DUPLICATES");
  for (const u of users) ensure(f.users.some(p => p.id === u.id && p.email === u.email) &&
    u.lastName === f.runId, "D1_USER_OWNERSHIP");
  for (const s of sessions) ensure(f.sessions.some(p => p.id === s.id && p.userId === s.userId) &&
    users.some(u => u.id === s.userId) && s.userAgent === "official-d1:" + f.runId, "D1_SESSION_OWNERSHIP");
}
export async function finalize(f: Fixtures, log: Journal) {
  validateFixtures(f);
  const userIds = f.users.map(u => u.id), sessionIds = f.sessions.map(s => s.id);
  const disabledHash = await argon2.hash(generateSecureToken(), { type: argon2.argon2id });
  const changed = await checked(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id=ANY(${userIds}::uuid[]) FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM sessions
      WHERE id=ANY(${sessionIds}::uuid[]) OR user_id=ANY(${userIds}::uuid[]) FOR UPDATE`;
    const users = await tx.user.findMany({ where: { id: { in: userIds } },
      select: { id: true, email: true, lastName: true } });
    const sessions = await tx.session.findMany({ where: { OR: [{ id: { in: sessionIds } }, { userId: { in: userIds } }] },
      select: { id: true, userId: true, userAgent: true } });
    assertCredentialOwnership(f, users, sessions);
    const userResult = await tx.user.updateMany({ where: { id: { in: users.map(u => u.id) } },
      data: { status: "DISABLED", disabledAt: new Date(), passwordHash: disabledHash } });
    const sessionResult = await tx.session.updateMany({ where: { id: { in: sessions.map(s => s.id) } },
      data: { revokedAt: new Date() } });
    ensure(userResult.count === users.length && sessionResult.count === sessions.length, "D1_FINALIZATION_COUNT");
    return { users: users.length, sessions: sessions.length };
  });
  await observe(async client => {
    // Read on a fresh connection; the replacement hash is only a bound parameter, never evidence.
    const result = await client.query<{ users: number; sessions: number; invalid: boolean }>(
      `SELECT (SELECT count(*)::int FROM users WHERE id=ANY($1::uuid[])) AS users,
       (SELECT count(*)::int FROM sessions WHERE id=ANY($2::uuid[])) AS sessions,
       EXISTS(SELECT 1 FROM users WHERE id=ANY($1::uuid[])
         AND (status<>'DISABLED' OR disabled_at IS NULL OR password_hash<>$3))
       OR EXISTS(SELECT 1 FROM sessions WHERE (id=ANY($2::uuid[]) OR user_id=ANY($1::uuid[]))
         AND (revoked_at IS NULL OR NOT(id=ANY($2::uuid[])))) AS invalid`,
      [userIds, sessionIds, disabledHash]);
    const row = result.rows[0];
    ensure(row && !row.invalid && row.users === changed.users && row.sessions === changed.sessions,
      "D1_CREDENTIAL_VERIFICATION");
  });
  log.state.credentialsDisabled = changed.users === 8 && changed.sessions === 10;
  if (log.state.credentialsDisabled) evidence(log, "d1-credentials-disabled", { users: 8, sessions: 10 });
  else {
    log.state.diagnostics ??= [];
    log.state.diagnostics.push({ kind: "d1-partial-finalization", ...changed });
    log.save("d1-partial-finalization-verified");
  }
}
