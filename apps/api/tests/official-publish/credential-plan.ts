import { randomUUID } from "node:crypto";

import type { PublicationRunMode } from "./authorization.js";

import {
  assertPublicationAdminOwnership,
  assertAcademicCredentialOwnership,
  type PublicationAdminIdentity,
  type AcademicCredentialIdentity,
} from "./credential-ownership.js";

export interface ReservedPublicationCredentials {
  readonly administrator: PublicationAdminIdentity;

  readonly academic: AcademicCredentialIdentity | null;
}

export function reservePublicationCredentials(
  mode: PublicationRunMode,

  plan: {
    runId: string;
    userId: string;
  },

  generateId: () => string = randomUUID,
): ReservedPublicationCredentials {
  const administrator = Object.freeze({
    mode,

    runId: plan.runId,

    userId: plan.userId,
  });

  assertPublicationAdminOwnership(administrator, null, []);

  if (mode !== "C5") {
    return Object.freeze({
      administrator,
      academic: null,
    });
  }

  const academic = Object.freeze({
    runId: administrator.runId,

    administratorId: administrator.userId,

    studentIds: Object.freeze([generateId(), generateId()]),
  });

  assertAcademicCredentialOwnership(academic, [], []);

  return Object.freeze({
    administrator,
    academic,
  });
}
