import { describe, expect, it } from "vitest";

import { officialAssessmentsEnabled } from "../src/modules/assessments/assessment.config.js";

const devUrl =
  "postgresql://kaqchikel_evaluaciones_dev_app:mock@localhost:5433/kaqchikel_evaluaciones_dev";

const testUrl =
  "postgresql://kaqchikel_ensayo_72a1b2c3:mock@localhost:5433/kaqchikel_ensayo_20261119_72a1b2c3";

function devConfig(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "development",
    OFFICIAL_ASSESSMENTS_ENABLED: "true",
    ASSESSMENTS_DEV_MODE: "local-functional",
    ASSESSMENTS_DEV_DATABASE_URL: devUrl,
    DATABASE_URL: devUrl,
    ...overrides,
  };
}

describe("F1 - Entorno funcional de evaluaciones", () => {
  it("habilita el entorno local autorizado", () => {
    expect(officialAssessmentsEnabled(devConfig())).toBe(true);
  });

  it.each([
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { NODE_ENV: undefined },
    { OFFICIAL_ASSESSMENTS_ENABLED: "false" },
    { OFFICIAL_ASSESSMENTS_ENABLED: undefined },
    { ASSESSMENTS_DEV_MODE: undefined },
    { ASSESSMENTS_DEV_MODE: "invalid" },
    { ASSESSMENTS_DEV_DATABASE_URL: undefined },
    { DATABASE_URL: undefined },
    { DATABASE_URL: testUrl },
    { OFFICIAL_TEST_ENV: "disposable-development" },
    { OFFICIAL_TEST_DATABASE_URL: testUrl },
  ])("rechaza configuración incorrecta: %j", (overrides) => {
    expect(officialAssessmentsEnabled(devConfig(overrides))).toBe(false);
  });

  it.each([
    devUrl.replace(":5433/kaqchikel_evaluaciones_dev", ":5433/kaqchikel"),
    testUrl,

    devUrl.replace("kaqchikel_evaluaciones_dev_app", "kaqchikel_app"),

    devUrl.replace("localhost", "example.invalid"),

    devUrl.replace(":5433/", ":5432/"),

    devUrl.replace(":mock@", "@"),

    `${devUrl}?schema=public`,

    `${devUrl}#invalid`,

    "invalid-url",

    devUrl.replace("postgresql:", "mysql:"),
  ])("rechaza un destino no autorizado: %s", (url) => {
    expect(
      officialAssessmentsEnabled(
        devConfig({
          DATABASE_URL: url,
          ASSESSMENTS_DEV_DATABASE_URL: url,
        }),
      ),
    ).toBe(false);
  });

  it("conserva el acceso al ensayo oficial", () => {
    expect(
      officialAssessmentsEnabled({
        NODE_ENV: "test",
        OFFICIAL_ASSESSMENTS_ENABLED: "true",
        OFFICIAL_TEST_ENV: "disposable-development",
        OFFICIAL_TEST_DATABASE_URL: testUrl,
        DATABASE_URL: testUrl,
      }),
    ).toBe(true);
  });

  it("rechaza la base funcional en modalidad de ensayo", () => {
    expect(
      officialAssessmentsEnabled({
        NODE_ENV: "test",
        OFFICIAL_ASSESSMENTS_ENABLED: "true",
        OFFICIAL_TEST_ENV: "disposable-development",
        OFFICIAL_TEST_DATABASE_URL: devUrl,
        DATABASE_URL: devUrl,
      }),
    ).toBe(false);
  });
});
