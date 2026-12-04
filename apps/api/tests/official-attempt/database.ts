import type { Client } from "pg";

import type { Prisma } from "../../src/generated/prisma/client.js";

import {
  checked as sharedChecked,
  observe as sharedObserve,
  inventory,
} from "../official-draft/database.js";

import { authorizeRun } from "./authorization.js";

export { inventory, identitySql } from "../official-draft/database.js";

export async function checked<T>(
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return sharedChecked(action, authorizeRun);
}

export async function observe<T>(
  action: (client: Client) => Promise<T>,
): Promise<T> {
  return sharedObserve(action, authorizeRun);
}

export async function snapshot() {
  return observe((client) => inventory(client));
}
