import { withPreservedCleanup } from "../official-support/cleanup.js";

interface StudentHttpCleanup {
  resetReadProof: () => void;
  restoreConsole: () => void;
  disconnect: () => Promise<void>;
}

export async function withStudentHttpCleanup<T>(
  work: () => Promise<T>,
  cleanup: StudentHttpCleanup,
): Promise<T> {
  return withPreservedCleanup(work, async () => {
    cleanup.resetReadProof();

    cleanup.restoreConsole();

    try {
      await cleanup.disconnect();
    } catch {
      // Mantener el diagnóstico sanitizado de D1.
      // No propagar información privada del driver.
      throw new Error("D1_CLIENT_CLOSE_FAILED");
    }
  });
}

export async function withStudentHttpLifecycle<T>(
  work: (beforeClosure: () => Promise<void>) => Promise<T>,

  cleanup: StudentHttpCleanup,
): Promise<T> {
  let cleanupAttempted = false;

  const cleanupOnce = async (): Promise<void> => {
    if (cleanupAttempted) {
      return;
    }

    cleanupAttempted = true;

    await withStudentHttpCleanup(async () => undefined, cleanup);
  };

  return withPreservedCleanup(() => work(cleanupOnce), cleanupOnce);
}
