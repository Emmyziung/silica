import { AuthenticationChallengePurpose } from "../../generated/prisma/enums.js";
import { UserRole, UserStatus } from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";

export class PlatformAdministratorAlreadyExistsError extends Error {
  constructor() {
    super("A platform administrator already exists.");
    this.name = "PlatformAdministratorAlreadyExistsError";
  }
}

export interface PersistPlatformAdminBootstrapInput {
  email: string;
  passwordHash: string;
  bootstrapTokenDigest: Buffer;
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

  await transaction.authenticationChallenge.create({
    data: {
      userId: user.id,
      purpose: AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
      secretDigest: Uint8Array.from(input.bootstrapTokenDigest),
      maxAttempts: 5,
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
