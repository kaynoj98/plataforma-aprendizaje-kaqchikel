import { resolve } from "node:path";
import { it, vi } from "vitest";
import { runPublicationExecution } from "./http-execution.js";
import { withOfficialExecutionBoundary } from "../official-support/execution-boundary.js";

vi.mock(
  "../../src/lib/prisma.js",

  async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("../../src/lib/prisma.js")>();

    const { transactionControl } = await import("./transaction-control.js");

    const real = actual.prisma;

    const originalTransaction = real.$transaction.bind(real);

    const dispatchTransaction = (...args: unknown[]) => {
      const interceptor = transactionControl.next;

      // Consume the interceptor exactly once.

      transactionControl.next = undefined;

      const transaction = interceptor
        ? interceptor(originalTransaction)
        : originalTransaction;

      return Reflect.apply(transaction, real, args);
    };

    const facade = new Proxy(real, {
      get(target, property) {
        if (property === "$transaction") {
          return dispatchTransaction;
        }

        const value = Reflect.get(target, property, target);

        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    return {
      ...actual,
      prisma: facade,
    };
  },
);

it("C3/C4/C5 real administrative transitions, rollback, races and retained history", () =>
  withOfficialExecutionBoundary(
    "PUBLICATION",

    () => runPublicationExecution(resolve(".cache", "official-draft")),
  ));
