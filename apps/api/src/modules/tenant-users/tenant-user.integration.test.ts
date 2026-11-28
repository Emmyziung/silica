import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../shared/crypto/opaque-token.js";
import {
  authenticationChallengeService,
} from "../auth/challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { buildTenantAuthenticationLink } from "../email/email-link.js";
import { emailOutboxCryptography } from "../email/email-outbox.crypto.js";
import { emailOutboxService } from "../email/email-outbox.service.js";
import {
  InvalidAccountActivationError,
  TenantUserInvitationDeniedError,
} from "./tenant-user.errors.js";
import { PrismaTenantUserRepository } from "./tenant-user.repository.js";
import { TenantUserService } from "./tenant-user.service.js";

const rollbackMarker = new Error("ROLL_BACK_TENANT_USER_INTEGRATION_TEST");

function tenantUserService(
  transaction: Prisma.TransactionClient,
  now: Date,
): TenantUserService {
  return new TenantUserService({
    acceptPassword: async (candidate) => String(candidate),
    buildActivationLink: buildTenantAuthenticationLink,
    challengeService: authenticationChallengeService,
    emailOutboxService,
    flowService: authenticationFlowService,
    generateId: randomUUID,
    hashAcceptedPassword: async () => "module-three-activation-password-hash",
    now: () => now,
    repository: new PrismaTenantUserRepository((operation) =>
      operation(transaction),
    ),
  });
}

async function activationCredentials(
  transaction: Prisma.TransactionClient,
  userId: string,
) {
  const outbox = await transaction.emailOutboxMessage.findFirstOrThrow({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  const model = emailOutboxCryptography.reveal(
    {
      id: outbox.id,
      schoolId: outbox.schoolId,
      userId: outbox.userId,
      kind: outbox.kind,
      recipientEmail: outbox.recipientEmail,
      templateAlias: outbox.templateAlias,
    },
    {
      encryptedTemplateModel: Buffer.from(outbox.encryptedTemplateModel),
      encryptionKeyVersion: outbox.encryptionKeyVersion,
      encryptionNonce: Buffer.from(outbox.encryptionNonce),
      encryptionTag: Buffer.from(outbox.encryptionTag),
    },
  );
  const link = new URL(String(model.activationUrl));
  const fragment = new URLSearchParams(link.hash.slice(1));

  return {
    challengeId: fragment.get("challenge"),
    challengeSecret: fragment.get("challenge_secret"),
    flowId: fragment.get("flow"),
    flowToken: fragment.get("flow_token"),
    password: "the invited user chooses this password",
  };
}

afterAll(async () => {
  await disconnectDatabase();
});

describe("tenant user invitation and activation persistence", () => {
  it("binds tenant identity, enforces admin step-up, and consumes activation once", async () => {
    let assertionsCompleted = false;

    try {
      await managementDatabase.$transaction(async (transaction) => {
        const now = new Date();
        const suffix = randomUUID().slice(0, 8);
        const school = await transaction.school.create({
          data: {
            name: "Module Three Tenant User School",
            slug: `module-three-users-${suffix}`,
            status: SchoolStatus.ACTIVE,
            timezone: "Africa/Lagos",
          },
        });
        const administratorEmail = `administrator-${suffix}@example.test`;
        const administrator = await transaction.user.create({
          data: {
            schoolId: school.id,
            role: UserRole.SCHOOL_ADMIN,
            status: UserStatus.ACTIVE,
            email: administratorEmail,
            normalizedEmail: administratorEmail,
            passwordHash: "module-three-administrator-password-hash",
            passwordChangedAt: now,
            emailVerifiedAt: now,
          },
        });
        await transaction.school.update({
          where: { id: school.id },
          data: { initialAdministratorId: administrator.id },
        });
        const initialPasskey = await transaction.passkeyCredential.create({
          data: {
            userId: administrator.id,
            schoolId: school.id,
            name: "Tenant administrator test passkey",
            credentialId: randomBytes(32),
            publicKey: randomBytes(64),
          },
        });
        const session = await transaction.session.create({
          data: {
            userId: administrator.id,
            schoolId: school.id,
            tokenHash: randomBytes(32),
            roleSnapshot: UserRole.SCHOOL_ADMIN,
            createdAt: now,
            lastActivityAt: now,
            passwordAuthenticatedAt: now,
            mfaAuthenticatedAt: now,
            mfaMethod: AuthenticationMfaMethod.PASSKEY,
            idleExpiresAt: new Date(now.getTime() + 30 * 60_000),
            absoluteExpiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
          },
        });
        const service = tenantUserService(transaction, now);
        const actor = {
          actorUserId: administrator.id,
          sessionId: session.id,
          schoolId: school.id,
        };
        const teacher = await service.invite(
          {
            email: `teacher-${suffix}@example.test`,
            role: UserRole.TEACHER,
          },
          actor,
        );
        const teacherCredentials = await activationCredentials(
          transaction,
          teacher.userId,
        );
        const otherSchool = await transaction.school.create({
          data: {
            name: "Other School",
            slug: `other-school-${suffix}`,
            status: SchoolStatus.ACTIVE,
            timezone: "Africa/Lagos",
          },
        });
        const csrf = { csrfVerified: true };
        await expect(
          service.activate(teacherCredentials, csrf, otherSchool.id),
        ).rejects.toBeInstanceOf(InvalidAccountActivationError);

        const challengeId = String(teacherCredentials.challengeId);
        await expect(transaction.authenticationChallenge.findUniqueOrThrow({
          where: { id: challengeId },
        })).resolves.toMatchObject({ attemptCount: 0, consumedAt: null });
        await expect(service.activate({
          ...teacherCredentials,
          challengeSecret: generateOpaqueToken(),
        }, csrf, school.id)).rejects.toBeInstanceOf(InvalidAccountActivationError);
        await expect(transaction.authenticationChallenge.findUniqueOrThrow({
          where: { id: challengeId },
        })).resolves.toMatchObject({ attemptCount: 1, consumedAt: null });

        await expect(
          service.activate(teacherCredentials, csrf, school.id),
        ).resolves.toMatchObject({
          schoolId: school.id,
          userId: teacher.userId,
          status: UserStatus.ACTIVE,
        });
        await expect(
          service.activate(teacherCredentials, csrf, school.id),
        ).rejects.toBeInstanceOf(InvalidAccountActivationError);

        await transaction.passkeyCredential.delete({
          where: { id: initialPasskey.id },
        });

        await expect(
          service.invite(
            {
              email: `second-admin-denied-${suffix}@example.test`,
              role: UserRole.SCHOOL_ADMIN,
            },
            actor,
          ),
        ).rejects.toBeInstanceOf(TenantUserInvitationDeniedError);

        await transaction.passkeyCredential.create({
          data: {
            userId: administrator.id,
            schoolId: school.id,
            name: "Integration passkey",
            credentialId: randomBytes(32),
            publicKey: randomBytes(64),
          },
        });
        const secondAdministrator = await service.invite(
          {
            email: `second-admin-${suffix}@example.test`,
            role: UserRole.SCHOOL_ADMIN,
          },
          actor,
        );
        const administratorCredentials = await activationCredentials(
          transaction,
          secondAdministrator.userId,
        );

        await expect(
          service.activate(administratorCredentials, csrf, school.id),
        ).resolves.toMatchObject({
          schoolId: school.id,
          userId: secondAdministrator.userId,
          status: UserStatus.PENDING_VERIFICATION,
        });

        const [persistedTeacher, persistedAdministrator] = await Promise.all([
          transaction.user.findUniqueOrThrow({ where: { id: teacher.userId } }),
          transaction.user.findUniqueOrThrow({
            where: { id: secondAdministrator.userId },
          }),
        ]);
        expect(persistedTeacher).toMatchObject({
          role: UserRole.TEACHER,
          status: UserStatus.ACTIVE,
          schoolId: school.id,
        });
        expect(persistedAdministrator).toMatchObject({
          role: UserRole.SCHOOL_ADMIN,
          status: UserStatus.PENDING_VERIFICATION,
          schoolId: school.id,
        });

        assertionsCompleted = true;
        throw rollbackMarker;
      });
    } catch (error: unknown) {
      if (error !== rollbackMarker) {
        throw error;
      }
    }

    expect(assertionsCompleted).toBe(true);
  });
});
