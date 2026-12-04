/**
 * Habilitación del módulo de evaluaciones oficiales.
 *
 * Entornos autorizados:
 * 1. Ensayo automatizado aislado.
 * 2. Desarrollo funcional local.
 *
 * La base principal y producción permanecen deshabilitadas.
 */

function assessmentsDevelopmentEnabled(config: NodeJS.ProcessEnv): boolean {
  if (
    config.NODE_ENV !== "development" ||
    config.OFFICIAL_ASSESSMENTS_ENABLED !== "true" ||
    config.ASSESSMENTS_DEV_MODE !== "local-functional" ||
    !config.ASSESSMENTS_DEV_DATABASE_URL ||
    config.DATABASE_URL !== config.ASSESSMENTS_DEV_DATABASE_URL ||
    config.OFFICIAL_TEST_ENV !== undefined ||
    config.OFFICIAL_TEST_DATABASE_URL !== undefined
  ) {
    return false;
  }

  try {
    const url = new URL(config.ASSESSMENTS_DEV_DATABASE_URL);

    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname === "localhost" &&
      url.port === "5433" &&
      url.pathname === "/kaqchikel_evaluaciones_dev" &&
      decodeURIComponent(url.username) === "kaqchikel_evaluaciones_dev_app" &&
      Boolean(url.password) &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function officialAssessmentsEnabled(
  config: NodeJS.ProcessEnv = process.env,
): boolean {
  // Desarrollo funcional local.

  if (config.NODE_ENV === "development") {
    return assessmentsDevelopmentEnabled(config);
  }

  // Ensayo automatizado oficial.
  // Se conserva la lógica original de aislamiento.

  if (
    config.OFFICIAL_ASSESSMENTS_ENABLED !== "true" ||
    config.NODE_ENV !== "test" ||
    config.OFFICIAL_TEST_ENV !== "disposable-development" ||
    !config.OFFICIAL_TEST_DATABASE_URL ||
    config.DATABASE_URL !== config.OFFICIAL_TEST_DATABASE_URL
  ) {
    return false;
  }

  try {
    const url = new URL(config.OFFICIAL_TEST_DATABASE_URL);

    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname === "localhost" &&
      url.port === "5433" &&
      url.pathname === "/kaqchikel_ensayo_20261119_72a1b2c3" &&
      decodeURIComponent(url.username) === "kaqchikel_ensayo_72a1b2c3" &&
      Boolean(url.password) &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
