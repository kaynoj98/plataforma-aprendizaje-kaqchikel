import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/prisma.js", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: Prisma no permitido.");
});

vi.mock("@prisma/adapter-pg", () => {
  throw new Error(
    "TEST_ISOLATION_VIOLATION: Adaptador PostgreSQL no permitido.",
  );
});

vi.mock("pg", () => {
  throw new Error("TEST_ISOLATION_VIOLATION: PostgreSQL no permitido.");
});

import type { PublicationRunMode } from "./official-publish/authorization.js";

import {
  assertPublicationAdminOwnership,
  assertAcademicCredentialOwnership,
  type PublicationAdminIdentity,
  type AcademicCredentialIdentity,
  type CredentialUser,
  type CredentialSession,
} from "./official-publish/credential-ownership.js";

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

const STUDENT_1 = "22222222-2222-4222-8222-222222222222";

const STUDENT_2 = "33333333-3333-4333-8333-333333333333";

const SESSION_1 = "44444444-4444-4444-8444-444444444444";

const SESSION_2 = "55555555-5555-4555-8555-555555555555";

const SESSION_3 = "66666666-6666-4666-8666-666666666666";

const FOREIGN_ID = "99999999-9999-4999-8999-999999999999";

const modes: PublicationRunMode[] = ["C3", "C4", "C5"];

function makeAdminIdentity(
  mode: PublicationRunMode = "C5",
): PublicationAdminIdentity {
  return {
    mode,
    runId: RUN_ID,
    userId: ADMIN_ID,
  };
}

function makeAdmin(mode: PublicationRunMode = "C5"): CredentialUser {
  return {
    id: ADMIN_ID,

    email: "official-" + mode.toLowerCase() + "-" + RUN_ID + "@example.invalid",

    lastName: RUN_ID,
  };
}

function makeSessions(mode: PublicationRunMode = "C5"): CredentialSession[] {
  return [SESSION_1, SESSION_2, SESSION_3].map((id) => ({
    id,

    userId: ADMIN_ID,

    userAgent: "official-" + mode.toLowerCase() + ":" + RUN_ID,
  }));
}

const academicIdentity: AcademicCredentialIdentity = {
  runId: RUN_ID,

  administratorId: ADMIN_ID,

  studentIds: [STUDENT_1, STUDENT_2],
};

function makeStudent(id: string): CredentialUser {
  return {
    id,

    email: "official-c5-" + RUN_ID + "-" + id + "@example.invalid",

    lastName: RUN_ID,
  };
}

function makeStudents(): CredentialUser[] {
  return [makeStudent(STUDENT_1), makeStudent(STUDENT_2)];
}

describe("C3-C5 - Propiedad del administrador sintético", () => {
  it.each(modes)(
    "acepta al administrador y sus sesiones propias de %s",
    (mode) => {
      const sessions = makeSessions(mode).slice(0, 2);

      expect(
        assertPublicationAdminOwnership(
          makeAdminIdentity(mode),
          makeAdmin(mode),
          sessions,
        ),
      ).toEqual({
        userPresent: true,

        sessionIds: [SESSION_1, SESSION_2],
      });
    },
  );

  it.each([0, 1, 3])(
    "reconoce las sesiones propias cuando existen %i",
    (count) => {
      const sessions = makeSessions().slice(0, count);

      expect(
        assertPublicationAdminOwnership(
          makeAdminIdentity(),
          makeAdmin(),
          sessions,
        ),
      ).toEqual({
        userPresent: true,

        sessionIds: sessions.map((session) => session.id),
      });
    },
  );

  it("reconoce una preparación totalmente revertida", () => {
    expect(
      assertPublicationAdminOwnership(makeAdminIdentity(), null, []),
    ).toEqual({
      userPresent: false,
      sessionIds: [],
    });
  });

  const invalidUsers: {
    name: string;
    changes: Partial<CredentialUser>;
  }[] = [
    {
      name: "identificador ajeno",
      changes: {
        id: FOREIGN_ID,
      },
    },
    {
      name: "correo de otro modo",
      changes: {
        email: makeAdmin("C3").email,
      },
    },
    {
      name: "runId ajeno",
      changes: {
        lastName: FOREIGN_ID,
      },
    },
  ];

  it.each(invalidUsers)("rechaza administrador con $name", ({ changes }) => {
    expect(() =>
      assertPublicationAdminOwnership(
        makeAdminIdentity(),
        {
          ...makeAdmin(),
          ...changes,
        },
        makeSessions().slice(0, 2),
      ),
    ).toThrow("OFFICIAL_PUBLICATION_ADMIN_OWNERSHIP");
  });

  const invalidSessions: {
    name: string;
    changes: Partial<CredentialSession>;
  }[] = [
    {
      name: "usuario ajeno",
      changes: {
        userId: FOREIGN_ID,
      },
    },
    {
      name: "marcador de otro modo",
      changes: {
        userAgent: "official-c3:" + RUN_ID,
      },
    },
    {
      name: "marcador inexistente",
      changes: {
        userAgent: null,
      },
    },
    {
      name: "UUID inválido",
      changes: {
        id: "invalid-id",
      },
    },
  ];

  it.each(invalidSessions)("rechaza sesión con $name", ({ changes }) => {
    const sessions = makeSessions().slice(0, 2);

    sessions[0] = {
      ...sessions[0]!,
      ...changes,
    };

    expect(() =>
      assertPublicationAdminOwnership(
        makeAdminIdentity(),
        makeAdmin(),
        sessions,
      ),
    ).toThrow("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");
  });

  it("rechaza identificadores de sesiones duplicados", () => {
    const sessions = makeSessions().slice(0, 2);

    sessions[1] = {
      ...sessions[1]!,
      id: SESSION_1,
    };

    expect(() =>
      assertPublicationAdminOwnership(
        makeAdminIdentity(),
        makeAdmin(),
        sessions,
      ),
    ).toThrow("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");
  });

  it("rechaza sesiones sin administrador reservado", () => {
    expect(() =>
      assertPublicationAdminOwnership(
        makeAdminIdentity(),
        null,
        makeSessions().slice(0, 2),
      ),
    ).toThrow("OFFICIAL_PUBLICATION_SESSION_OWNERSHIP");
  });
});

describe("C5 - Propiedad de credenciales académicas", () => {
  it("acepta los dos estudiantes reservados", () => {
    expect(
      assertAcademicCredentialOwnership(academicIdentity, makeStudents(), []),
    ).toEqual({
      presentUserIds: [STUDENT_1, STUDENT_2],
    });
  });

  it("reconoce una preparación académica parcial", () => {
    expect(
      assertAcademicCredentialOwnership(
        academicIdentity,
        [makeStudent(STUDENT_2)],
        [],
      ),
    ).toEqual({
      presentUserIds: [STUDENT_2],
    });
  });

  it("reconoce la ausencia de estudiantes", () => {
    expect(assertAcademicCredentialOwnership(academicIdentity, [], [])).toEqual(
      {
        presentUserIds: [],
      },
    );
  });

  const invalidPlans = [
    {
      name: "un solo identificador",
      ids: [STUDENT_1],
    },
    {
      name: "identificadores duplicados",
      ids: [STUDENT_1, STUDENT_1],
    },
    {
      name: "identificador del administrador",
      ids: [STUDENT_1, ADMIN_ID],
    },
    {
      name: "UUID inválido",
      ids: [STUDENT_1, "invalid-id"],
    },
  ];

  it.each(invalidPlans)("rechaza un plan académico con $name", ({ ids }) => {
    expect(() =>
      assertAcademicCredentialOwnership(
        {
          ...academicIdentity,
          studentIds: ids,
        },
        [],
        [],
      ),
    ).toThrow("OFFICIAL_C5_ACADEMIC_PLAN_INVALID");
  });

  const invalidUsers: {
    name: string;
    users: CredentialUser[];
  }[] = [
    {
      name: "estudiante no reservado",

      users: [makeStudent(FOREIGN_ID)],
    },
    {
      name: "correo incorrecto",

      users: [
        {
          ...makeStudent(STUDENT_1),
          email: "foreign@example.invalid",
        },
      ],
    },
    {
      name: "runId incorrecto",

      users: [
        {
          ...makeStudent(STUDENT_1),
          lastName: FOREIGN_ID,
        },
      ],
    },
    {
      name: "usuario duplicado",

      users: [makeStudent(STUDENT_1), makeStudent(STUDENT_1)],
    },
  ];

  it.each(invalidUsers)(
    "rechaza registros académicos con $name",
    ({ users }) => {
      expect(() =>
        assertAcademicCredentialOwnership(academicIdentity, users, []),
      ).toThrow("OFFICIAL_C5_ACADEMIC_OWNERSHIP");
    },
  );

  it("rechaza sesiones inesperadas de estudiantes", () => {
    expect(() =>
      assertAcademicCredentialOwnership(academicIdentity, makeStudents(), [
        {
          id: SESSION_1,
          userId: STUDENT_1,
          userAgent: null,
        },
      ]),
    ).toThrow("OFFICIAL_C5_UNEXPECTED_STUDENT_SESSION");
  });
});
