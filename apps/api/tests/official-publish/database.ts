import type { Client } from "pg";
import type { Prisma } from "../../src/generated/prisma/client.js";
import {
  checked as sharedChecked,
  observe as sharedObserve,
} from "../official-draft/database.js";
import { authorizeRun } from "./authorization.js";

export { inventory, identitySql } from "../official-draft/database.js";

export function checked<T>(
  action: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return sharedChecked(action, authorizeRun);
}

export function observe<T>(action: (client: Client) => Promise<T>) {
  return sharedObserve(action, authorizeRun);
}
