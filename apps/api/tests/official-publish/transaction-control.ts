import type { prisma } from "../../src/lib/prisma.js";

type Transaction = typeof prisma.$transaction;

type TransactionInterceptor = (original: Transaction) => Transaction;

export const transactionControl: {
  next: TransactionInterceptor | undefined;
} = {
  next: undefined,
};
