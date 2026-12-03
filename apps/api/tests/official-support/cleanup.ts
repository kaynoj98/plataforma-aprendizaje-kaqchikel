/**
 * Ejecuta una operación y su limpieza exactamente una vez.
 *
 * Conserva el resultado original cuando ambas tienen éxito.
 * Si ambas fallan, conserva las dos excepciones.
 */
export async function withPreservedCleanup<T>(
  work: () => Promise<T>,
  cleanup: () => void | Promise<void>,
): Promise<T> {
  let result: T;

  try {
    result = await work();
  } catch (workError) {
    let cleanupFailure: { error: unknown } | undefined;

    try {
      await cleanup();
    } catch (cleanupError) {
      cleanupFailure = {
        error: cleanupError,
      };
    }

    if (cleanupFailure !== undefined) {
      throw new AggregateError(
        [workError, cleanupFailure.error],
        "OFFICIAL_WORK_AND_CLEANUP_FAILED",
        {
          cause: workError,
        },
      );
    }
    throw workError;
  }
  await cleanup();
  return result;
}
