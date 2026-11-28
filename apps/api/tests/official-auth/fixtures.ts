import { mkdirSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import argon2 from "argon2";
import { prisma } from "../../src/lib/prisma.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { hashToken } from "../../src/utils/token.js";
import { assertIdentity, type Identity } from "../official-support/isolation.js";
import { authorizeRun } from "./authorization.js";
import { manifestFor, requireExactIds, sameInventory, type Inventory, type Plan } from "./plan.js";

const quote = (identifier: string) => '"' + identifier.replace(/"/g, '""') + '"';
export async function checked<T>(readOnly: boolean, action: (tx: Prisma.TransactionClient) => Promise<T>) {
  authorizeRun(process.env);
  return prisma.$transaction(async tx => {
    if (readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const rows = await tx.$queryRaw<(Identity & { read_only: string })[]>`
      SELECT current_database() AS database, current_user AS username, session_user,
      host(inet_server_addr()) AS address, inet_server_port() AS port,
      current_setting('server_version_num') AS version, pg_is_in_recovery() AS recovery,
      current_setting('transaction_read_only') AS read_only,
      EXISTS (SELECT 1 FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
        AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)) AS unsafe_role
    `;
    assertIdentity(rows[0]);
    if (rows[0]?.read_only !== (readOnly ? "on" : "off")) throw new Error("OFFICIAL_AUTH_TRANSACTION_MODE");
    return action(tx);
  }, { isolationLevel: "ReadCommitted", timeout: 30000 });
}

export async function inventory(tx: Prisma.TransactionClient, userIds: string[]): Promise<Inventory> {
  const tables = await tx.$queryRaw<{ name: string }[]>`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname
  `;
  const result: Inventory = {};
  for (const { name } of tables) {
    // SQL identifiers originate in the catalog and are quoted; values stay parameterized.
    const filter = name === "users" ? "WHERE NOT (t.id = ANY($1::uuid[]))" :
      name === "sessions" ? "WHERE NOT (t.user_id = ANY($1::uuid[]))" : "";
    const params = filter ? [userIds] : [];
    const table = "public." + quote(name);
    const count = await tx.$queryRawUnsafe<{ count: number }[]>(
      "SELECT count(*)::integer AS count FROM " + table + " t " + filter, ...params);
    if ((count[0]?.count ?? Infinity) > 20000) throw new Error("OFFICIAL_AUTH_INVENTORY_LIMIT");
    const digest = await tx.$queryRawUnsafe<{ hash: string }[]>(
      "SELECT md5(coalesce(string_agg(h,'' ORDER BY h),'')) AS hash FROM " +
      "(SELECT md5(to_jsonb(t)::text) AS h FROM " + table + " t " + filter + ") rows", ...params);
    result[name] = { count: count[0]!.count, hash: digest[0]!.hash };
  }
  return result;
}

export function journal(plan: Plan) {
  const dir = resolve(".cache", "official-auth", plan.runId);
  if (existsSync(dir)) throw new Error("OFFICIAL_AUTH_RUN_ALREADY_EXISTS");
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, "manifest.json");
  const state = manifestFor(plan); // Only IDs, phase and aggregate hashes, never tokens/passwords.
  function save() {
    writeFileSync(file + ".tmp", JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  }
  save();
  return { state, save };
}
export type Journal = ReturnType<typeof journal>;

export async function prepare(plan: Plan, log: Journal) {
  const hashes = await Promise.all(plan.users.map(user => argon2.hash(user.password, { type: argon2.argon2id })));
  await checked(true, async tx => {
    if (await tx.user.count({ where: { id: { in: log.state.userIds } } }) ||
      await tx.session.count({ where: { id: { in: log.state.sessionIds } } })) {
      throw new Error("OFFICIAL_AUTH_UUID_COLLISION");
    }
    log.state.baseline = await inventory(tx, log.state.userIds);
  });
  log.state.phase = "before-fixtures";
  log.save(); // Durable manifest precedes the transaction, including all planned UUIDs.
  await checked(false, async tx => {
    for (const [index, user] of plan.users.entries()) {
      await tx.user.create({ data: {
        id: user.id, firstName: "Synthetic", lastName: plan.runId, email: user.email,
        passwordHash: hashes[index]!, role: user.role, profileType: user.profileType,
        status: user.status, emailVerifiedAt: user.status === "ACTIVE" ? new Date() : null,
      }, select: { id: true } });
    }
    for (const session of plan.sessions) {
      await tx.session.create({ data: {
        id: session.id, userId: session.userId, tokenHash: hashToken(session.token),
        expiresAt: new Date(Date.now() + (session.label === "expired" ? -3600000 : 3600000)),
        revokedAt: session.label === "revoked" ? new Date(Date.now() - 60000) : null,
        userAgent: "official-auth:" + plan.runId,
      }, select: { id: true } });
    }
  });
  log.state.phase = "fixtures-created"; log.save();
}

export async function recordLogin(plan: Plan, log: Journal, userId: string, token: string) {
  if (!log.state.userIds.includes(userId)) throw new Error("OFFICIAL_AUTH_UNKNOWN_USER");
  const session = await checked(true, tx => tx.session.findUnique({
    where: { tokenHash: hashToken(token) }, select: { id: true, userId: true },
  }));
  if (!session || session.userId !== userId || !plan.users.some(user => user.id === userId)) {
    throw new Error("OFFICIAL_AUTH_SESSION_OWNERSHIP");
  }
  log.state.sessionIds.push(session.id);
  log.state.phase = "login-recorded"; log.save();
}

async function rejectUnexpectedRelations(tx: Prisma.TransactionClient, log: Journal) {
  const references = await tx.$queryRaw<{
    schema: string; table: string; column: string; target: string; target_column: string; arity: number;
  }[]>`
    SELECT ns.nspname AS schema, src.relname AS table, a.attname AS column,
      dst.relname AS target, b.attname AS target_column, cardinality(fk.conkey) AS arity
    FROM pg_constraint fk
    JOIN pg_class src ON src.oid=fk.conrelid JOIN pg_namespace ns ON ns.oid=src.relnamespace
    JOIN pg_class dst ON dst.oid=fk.confrelid JOIN pg_namespace nd ON nd.oid=dst.relnamespace
    JOIN pg_attribute a ON a.attrelid=src.oid AND a.attnum=fk.conkey[1]
    JOIN pg_attribute b ON b.attrelid=dst.oid AND b.attnum=fk.confkey[1]
    WHERE fk.contype='f' AND nd.nspname='public' AND dst.relname IN ('users','sessions')
  `;
  for (const ref of references) {
    if (ref.arity !== 1 || ref.target_column !== "id") throw new Error("OFFICIAL_AUTH_UNREVIEWED_RELATION");
    if (ref.schema === "public" && ref.table === "sessions" && ref.column === "user_id" && ref.target === "users") continue;
    const found = await tx.$queryRawUnsafe<{ found: boolean }[]>(
      "SELECT EXISTS(SELECT 1 FROM " + quote(ref.schema) + "." + quote(ref.table) +
      " WHERE " + quote(ref.column) + " = ANY($1::uuid[])) AS found",
      ref.target === "users" ? log.state.userIds : log.state.sessionIds);
    if (found[0]?.found !== false) throw new Error("OFFICIAL_AUTH_UNEXPECTED_RELATIONS_NO_CLEANUP");
  }
}

export async function verifyAndClean(plan: Plan, log: Journal) {
  if (!log.state.baseline) throw new Error("OFFICIAL_AUTH_NO_BASELINE");
  log.state.phase = "before-cleanup"; log.save();
  await checked(false, async tx => {
    // Lock parents to prevent concurrent FK references while checking and deleting our own rows.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ANY(${log.state.userIds}::uuid[]) FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM sessions WHERE user_id = ANY(${log.state.userIds}::uuid[]) FOR UPDATE`;
    const users = await tx.user.findMany({ where: { id: { in: log.state.userIds } },
      select: { id: true, email: true, lastName: true } });
    requireExactIds(users.map(user => user.id), log.state.userIds);
    if (users.some(user => user.lastName !== plan.runId ||
      user.email !== plan.users.find(owned => owned.id === user.id)?.email)) throw new Error("OFFICIAL_AUTH_OWNER_MISMATCH");
    const sessions = await tx.session.findMany({ where: { userId: { in: log.state.userIds } }, select: { id: true } });
    requireExactIds(sessions.map(session => session.id), log.state.sessionIds);
    await rejectUnexpectedRelations(tx, log);
    if (!sameInventory(log.state.baseline!, await inventory(tx, log.state.userIds))) {
      throw new Error("OFFICIAL_AUTH_HISTORY_CHANGED_NO_CLEANUP");
    }
    const deletedSessions = await tx.session.deleteMany({
      where: { id: { in: log.state.sessionIds }, userId: { in: log.state.userIds } },
    });
    if (deletedSessions.count !== log.state.sessionIds.length) throw new Error("OFFICIAL_AUTH_CLEANUP_COUNT");
    const deletedUsers = await tx.user.deleteMany({ where: { id: { in: log.state.userIds } } });
    if (deletedUsers.count !== log.state.userIds.length) throw new Error("OFFICIAL_AUTH_CLEANUP_COUNT");
  });
  await checked(true, async tx => {
    if (!sameInventory(log.state.baseline!, await inventory(tx, []))) throw new Error("OFFICIAL_AUTH_FINAL_HISTORY_CHANGED");
  });
  log.state.phase = "cleaned-and-verified"; log.save();
}

