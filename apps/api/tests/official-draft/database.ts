import { Client } from "pg";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { prisma } from "../../src/lib/prisma.js";
import {
  assertIdentity,
  type Identity,
} from "../official-support/isolation.js";
import { authorizeRun } from "./authorization.js";
import type { Inventory, Owned } from "./plan.js";

type RunAuthorizer = (env: NodeJS.ProcessEnv) => {
  url: string;
  runId: string;
};

export const identitySql = `SELECT current_database() AS database, current_user AS username, session_user,
  host(inet_server_addr()) AS address, inet_server_port() AS port,
  current_setting('server_version_num') AS version, pg_is_in_recovery() AS recovery,
  current_setting('transaction_read_only') AS read_only,
  EXISTS (SELECT 1 FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
    AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)) AS unsafe_role`;

export async function checked<T>(
  action: (tx: Prisma.TransactionClient) => Promise<T>,
  authorize: RunAuthorizer = authorizeRun,
) {
  const { url } = authorize(process.env);

  if (process.env.DATABASE_URL !== url) {
    throw new Error("OFFICIAL_DATABASE_URL_MISMATCH");
  }

  return prisma.$transaction(
    async (tx) => {
      const rows =
        await tx.$queryRawUnsafe<(Identity & { read_only: string })[]>(
          identitySql,
        );

      assertIdentity(rows[0]);

      if (rows[0]?.read_only !== "off") {
        throw new Error("OFFICIAL_B3_TRANSACTION_MODE");
      }

      return action(tx);
    },
    {
      isolationLevel: "ReadCommitted",
      timeout: 30000,
    },
  );
}

// Fresh pg connection, never the Prisma transaction/pool that performed the write.
export async function observe<T>(
  action: (client: Client) => Promise<T>,
  authorize: RunAuthorizer = authorizeRun,
) {
  const { url } = authorize(process.env);

  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on -c statement_timeout=10000",
  });

  try {
    await client.connect();

    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const rows = await client.query<Identity & { read_only: string }>(
      identitySql,
    );

    assertIdentity(rows.rows[0]);

    if (rows.rows[0]?.read_only !== "on") {
      throw new Error("mode");
    }

    const value = await action(client);

    await client.query("COMMIT");

    return value;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"';

export async function inventory(
  client: Client,
  owned: Owned = {},
): Promise<Inventory> {
  const tables = await client.query<{ name: string }>(`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`);
  const result: Inventory = {};
  for (const { name } of tables.rows) {
    const ids = owned[name] ?? [];
    // Official evidence uses natural/composite keys, not a synthetic id column.
    // The allowlist is fixed; values always remain query parameters.
    const composite = name === "assessment_responses" || name === "assessment_item_results";
    const key = composite ? "(t.attempt_id::text || ':' || t.question_id::text)"
      : name === "assessment_submissions" ? "t.attempt_id" : "t.id";
    const filter = ids.length ? ` WHERE NOT (${key} = ANY($1::${composite ? "text" : "uuid"}[]))` : "";
    const params = ids.length ? [ids] : [];
    const table = "public." + quote(name);
    const count = await client.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM " + table + " t" + filter,
      params,
    );
    if ((count.rows[0]?.count ?? Infinity) > 20000)
      throw new Error("OFFICIAL_B3_INVENTORY_LIMIT");
    const hash = await client.query<{ hash: string }>(
      "SELECT md5(coalesce(string_agg(h,'' ORDER BY h),'')) AS hash FROM " +
        "(SELECT md5(to_jsonb(t)::text) AS h FROM " +
        table +
        " t" +
        filter +
        ") rows",
      params,
    );
    result[name] = { count: count.rows[0]!.count, hash: hash.rows[0]!.hash };
  }
  return result;
}
