import { AuthenticationChallengePurpose } from "../../generated/prisma/enums.js";
import {
  AuthenticationFlowPurpose,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { AUTHENTICATION_CHALLENGE_MAX_ATTEMPTS } from "../auth/challenges/authentication-challenge.constants.js";
import { AUTHENTICATION_FLOW_MAX_ATTEMPTS } from "../auth/flows/authentication-flow.constants.js";

export class PlatformAdministratorAlreadyExistsError extends Error {
  constructor() {
    super("A platform administrator already exists.");
    this.name = "PlatformAdministratorAlreadyExistsError";
  }
}

export interface PersistPlatformAdminBootstrapInput {
  userId: string;
  email: string;
  passwordHash: string;
  flowId: string;
  flowTokenDigest: Buffer;
  challengeId: string;
  challengeSecretDigest: Buffer;
  challengeTargetDigest: Buffer;
  createdAt: Date;
  expiresAt: Date;
}

export interface PlatformAdminBootstrapRepository {
  createFirst(
    input: PersistPlatformAdminBootstrapInput,
  ): Promise<{ userId: string }>;
}

export class PrismaPlatformAdminBootstrapRepository
  implements PlatformAdminBootstrapRepository
{
  async createFirst(
    input: PersistPlatformAdminBootstrapInput,
  ): Promise<{ userId: string }> {
    return managementDatabase.$transaction((transaction) =>
      persistFirstPlatformAdministrator(transaction, input),
    );
  }
}

export async function persistFirstPlatformAdministrator(
  transaction: Prisma.TransactionClient,
  input: PersistPlatformAdminBootstrapInput,
): Promise<{ userId: string }> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(741842310954325001::bigint)
  `;

  const existingAdministrator = await transaction.user.findFirst({
    where: { role: UserRole.PLATFORM_ADMIN },
    select: { id: true },
  });

  if (existingAdministrator) {
    throw new PlatformAdministratorAlreadyExistsError();
  }

  const user = await transaction.user.create({
    data: {
      id: input.userId,
      role: UserRole.PLATFORM_ADMIN,
      status: UserStatus.ACTIVE,
      email: input.email,
      normalizedEmail: input.email,
      passwordHash: input.passwordHash,
      passwordChangedAt: input.createdAt,
      emailVerifiedAt: input.createdAt,
    },
    select: { id: true },
  });

  await transaction.authenticationFlow.create({
    data: {
      id: input.flowId,
      userId: user.id,
      purpose: AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
      tokenHash: Uint8Array.from(input.flowTokenDigest),
      passwordAuthenticatedAt: input.createdAt,
      maxAttempts: AUTHENTICATION_FLOW_MAX_ATTEMPTS,
      expiresAt: input.expiresAt,
      createdAt: input.createdAt,
    },
  });

  await transaction.authenticationChallenge.create({
    data: {
      id: input.challengeId,
      flowId: input.flowId,
      userId: user.id,
      purpose: AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
      secretDigest: Uint8Array.from(input.challengeSecretDigest),
      targetDigest: Uint8Array.from(input.challengeTargetDigest),
      maxAttempts: AUTHENTICATION_CHALLENGE_MAX_ATTEMPTS,
      expiresAt: input.expiresAt,
      createdAt: input.createdAt,
    },
  });

  await transaction.securityEvent.create({
    data: {
      subjectUserId: user.id,
      eventType: "platform_admin.bootstrap_created",
      outcome: "SUCCESS",
      createdAt: input.createdAt,
    },
  });

  return { userId: user.id };
}

export const platformAdminBootstrapRepository =
  new PrismaPlatformAdminBootstrapRepository();
