import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicUser } from "../src/modules/auth/auth.types.js";
import type { UpdateMeInput } from "../src/modules/users/user.schemas.js";

const mocks = vi.hoisted(() => ({
  findUserByEmail: vi.fn(),
  createLoginSession: vi.fn(),
  verifyPassword: vi.fn(),
  updateMe: vi.fn(),
  sendEmailVerification: vi.fn(),
  sendPasswordReset: vi.fn(),
}));

vi.mock("../src/modules/auth/auth.repository.js", () => ({
  authRepository: {
    findUserByEmail: mocks.findUserByEmail,
    createLoginSession: mocks.createLoginSession,
  },
}));

vi.mock("../src/modules/users/user.repository.js", () => ({
  userRepository: {
    updateMe: mocks.updateMe,
  },
}));

vi.mock("argon2", () => ({
  default: {
    verify: mocks.verifyPassword,
  },
}));

vi.mock("../src/services/mail.service.js", () => ({
  mailService: {
    sendEmailVerification: mocks.sendEmailVerification,
    sendPasswordReset: mocks.sendPasswordReset,
  },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    NODE_ENV: "test",
    SESSION_DURATION_DAYS: 7,
    EMAIL_VERIFICATION_TOKEN_HOURS: 24,
    PASSWORD_RESET_TOKEN_MINUTES: 30,
  },
}));

vi.mock("../src/lib/prisma.js", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: Prisma real no permitido.");
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.");
});

import { authService } from "../src/modules/auth/auth.service.js";
import { userService } from "../src/modules/users/user.service.js";
import { hashToken } from "../src/utils/token.js";

const userId = "11111111-1111-4111-8111-111111111111";

const sessionId = "22222222-2222-4222-8222-222222222222";

const passwordHash = "SYNTHETIC_PRIVATE_PASSWORD_HASH";

const createdAt = new Date("2026-01-01T00:00:00.000Z");

const previousLogin = new Date("2026-01-02T00:00:00.000Z");

const expiresAt = new Date("2099-01-01T00:00:00.000Z");

const publicUser: PublicUser = {
  id: userId,
  firstName: "Usuario",
  lastName: "Sintetico",
  email: "student@example.test",
  role: "USER",
  profileType: "STUDENT",
  status: "ACTIVE",
  emailVerifiedAt: createdAt,
  lastLoginAt: previousLogin,
  createdAt,
  updatedAt: createdAt,
};

const loginUser = {
  ...publicUser,
  passwordHash,
};

const credentials = {
  email: " Student@Example.Test ",
  password: "SYNTHETIC_TEST_PASSWORD",
};

const metadata = {
  ipAddress: "127.0.0.1",
  userAgent: "Synthetic-Test",
};

beforeEach(() => {
  vi.resetAllMocks();

  mocks.findUserByEmail.mockResolvedValue({
    ...loginUser,
  });

  mocks.verifyPassword.mockResolvedValue(true);

  mocks.createLoginSession.mockResolvedValue({
    id: sessionId,
    expiresAt,
  });
});

describe("AuthService - login and public user projection", () => {
  it("preserves public fields and creates a session", async () => {
    const result = await authService.login(credentials, metadata);

    expect(result).toEqual({
      sessionToken: expect.any(String),
      sessionId,
      expiresAt,
      user: {
        ...publicUser,
        lastLoginAt: expect.any(Date),
      },
    });

    expect(result.sessionToken).not.toBe("");

    expect(result.user.lastLoginAt).not.toEqual(previousLogin);

    expect(result.user).not.toHaveProperty("passwordHash");

    expect(JSON.stringify(result)).not.toContain(passwordHash);

    expect(mocks.findUserByEmail).toHaveBeenCalledExactlyOnceWith(
      "student@example.test",
    );

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      passwordHash,
      credentials.password,
    );

    expect(mocks.createLoginSession).toHaveBeenCalledExactlyOnceWith({
      userId,
      tokenHash: hashToken(result.sessionToken),
      expiresAt: expect.any(Date),
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });
  });

  it("excludes unexpected private repository fields", async () => {
    mocks.findUserByEmail.mockResolvedValue({
      ...loginUser,
      resetTokenHash: "SYNTHETIC_PRIVATE_RESET_TOKEN",
      internalMetadata: "SYNTHETIC_PRIVATE_METADATA",
    });

    const result = await authService.login(credentials, metadata);

    expect(result.user).toEqual({
      ...publicUser,
      lastLoginAt: expect.any(Date),
    });

    expect(result.user).not.toHaveProperty("passwordHash");
    expect(result.user).not.toHaveProperty("resetTokenHash");
    expect(result.user).not.toHaveProperty("internalMetadata");

    expect(JSON.stringify(result.user)).not.toContain("SYNTHETIC_PRIVATE");
  });

  it("rejects an unknown user without creating a session", async () => {
    mocks.findUserByEmail.mockResolvedValue(null);

    await expect(
      authService.login(credentials, metadata),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
    });

    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.createLoginSession).not.toHaveBeenCalled();
  });

  it("rejects an invalid password", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      authService.login(credentials, metadata),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
    });

    expect(mocks.createLoginSession).not.toHaveBeenCalled();
  });

  const rejectedStatuses = [
    ["PENDING", "EMAIL_NOT_VERIFIED"],
    ["BLOCKED", "ACCOUNT_BLOCKED"],
    ["DISABLED", "ACCOUNT_DISABLED"],
  ] as const;

  it.each(rejectedStatuses)(
    "rejects account status %s",
    async (status, code) => {
      mocks.findUserByEmail.mockResolvedValue({
        ...loginUser,
        status,
      });

      await expect(
        authService.login(credentials, metadata),
      ).rejects.toMatchObject({
        statusCode: 403,
        code,
      });

      expect(mocks.verifyPassword).toHaveBeenCalledTimes(1);

      expect(mocks.createLoginSession).not.toHaveBeenCalled();
    },
  );

  it("preserves the original session creation failure", async () => {
    const original = new Error("SYNTHETIC_SESSION_CREATION_FAILURE");

    mocks.createLoginSession.mockRejectedValueOnce(original);

    await expect(authService.login(credentials, metadata)).rejects.toBe(
      original,
    );
  });
});

describe("UserService - updateMe", () => {
  const input: UpdateMeInput = {
    firstName: "Actualizado",
    profileType: "TEACHER",
  };

  it("returns the original repository result", async () => {
    const updatedUser = {
      ...publicUser,
      ...input,
      blockedAt: null,
      blockedReason: null,
      disabledAt: null,
    };

    mocks.updateMe.mockResolvedValueOnce(updatedUser);

    const result = await userService.updateMe(userId, input);

    expect(result).toBe(updatedUser);

    expect(mocks.updateMe).toHaveBeenCalledExactlyOnceWith(userId, input);
  });

  it("preserves an asynchronous repository rejection", async () => {
    const original = new Error("SYNTHETIC_ASYNC_UPDATE_FAILURE");

    mocks.updateMe.mockRejectedValueOnce(original);

    await expect(userService.updateMe(userId, input)).rejects.toBe(original);

    expect(mocks.updateMe).toHaveBeenCalledTimes(1);
  });

  it("preserves a synchronous repository exception", async () => {
    const original = new Error("SYNTHETIC_SYNC_UPDATE_FAILURE");

    mocks.updateMe.mockImplementationOnce(() => {
      throw original;
    });

    await expect(userService.updateMe(userId, input)).rejects.toBe(original);

    expect(mocks.updateMe).toHaveBeenCalledTimes(1);
  });
});
