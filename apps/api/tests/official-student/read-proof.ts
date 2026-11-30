import type { Prisma } from "../../src/generated/prisma/client.js";
import { assertIdentity, type Identity } from "../official-support/isolation.js";

export const readProof = { active: false, verified: 0 };
export function instrumentReadTransaction(tx: Prisma.TransactionClient, identitySql: string) {
  let verified = false;
  return new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === "$queryRaw") return async (...args: unknown[]) => {
        if (!verified) {
          const rows = await target.$queryRawUnsafe<(Identity & { read_only: string; isolation: string })[]>(
            "SELECT d.*, current_setting('transaction_isolation') AS isolation FROM (" + identitySql + ") d");
          assertIdentity(rows[0]);
          if (rows[0]?.read_only !== "on" || rows[0]?.isolation !== "repeatable read")
            throw new Error("D1_ACTUAL_TRANSACTION_MODE");
          verified = true;
          readProof.verified++;
        }
        return Reflect.apply(value, target, args);
      };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
