import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

const connectionGuard = vi.hoisted(() => ({
  attempts: 0,
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    NODE_ENV: "test",
    SESSION_DURATION_DAYS: 7,
    WEB_ORIGIN: "http://localhost:3000",

    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_REGION: "garage",
    S3_ACCESS_KEY: "disabled",
    S3_SECRET_KEY: "disabled",
    S3_BUCKET: "disabled",
    S3_FORCE_PATH_STYLE: true,

    MEDIA_MAX_UPLOAD_MB: 1,
  },
}));

vi.mock("../src/config/envSchema.js", () => ({
  env: {
    WEB_ORIGIN: "http://localhost:3000",
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: new Proxy(
    {},
    {
      get() {
        connectionGuard.attempts += 1;

        throw new Error(
          "TEST_ISOLATION_VIOLATION: " +
            "La prueba de rutas inexistentes no debe utilizar Prisma.",
        );
      },
    },
  ),
}));

vi.mock("@prisma/adapter-pg", () => {
  connectionGuard.attempts += 1;

  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  connectionGuard.attempts += 1;

  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.");
});

vi.mock("../src/services/storage.service.js", () => ({
  storageService: {
    createAccessUrl: vi.fn(() => {
      connectionGuard.attempts += 1;

      throw new Error(
        "TEST_ISOLATION_VIOLATION: Acceso multimedia no permitido.",
      );
    }),
  },
}));

vi.mock("../src/modules/auth/auth.service.js", () => ({
  authService: {
    validateSession: vi.fn(() => {
      connectionGuard.attempts += 1;

      throw new Error(
        "TEST_ISOLATION_VIOLATION: " +
          "La ruta inexistente no debe validar sesiones.",
      );
    }),
  },
}));

import { app } from "../src/app.js";

afterEach(() => {
  expect(connectionGuard.attempts).toBe(0);
});

describe("Rutas inexistentes", () => {
  it("debe responder 404 con el formato definido", async () => {
    const response = await request(app).get("/api/v1/no-existe").expect(404);

    expect(response.body).toEqual({
      success: false,
      error: {
        code: "ROUTE_NOT_FOUND",
        message: "La ruta GET /api/v1/no-existe no existe.",
      },
    });
  });
});
