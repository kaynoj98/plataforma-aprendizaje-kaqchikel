// A2: opt-in only in the isolated test process. Never enable on the main database.
export function officialAssessmentsEnabled(config: NodeJS.ProcessEnv = process.env): boolean {
  if (config.OFFICIAL_ASSESSMENTS_ENABLED !== "true" || config.NODE_ENV !== "test" ||
    config.OFFICIAL_TEST_ENV !== "disposable-development" ||
    !config.OFFICIAL_TEST_DATABASE_URL ||
    config.DATABASE_URL !== config.OFFICIAL_TEST_DATABASE_URL) return false;
  try {
    const url = new URL(config.OFFICIAL_TEST_DATABASE_URL);
    return ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname === "localhost" && url.port === "5433" &&
      url.pathname === "/kaqchikel_ensayo_20261119_72a1b2c3" &&
      decodeURIComponent(url.username) === "kaqchikel_ensayo_72a1b2c3" &&
      Boolean(url.password) && !url.search && !url.hash;
  } catch { return false; }
}

