import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { SchoolApprovalDeniedError } from "./school-approval.errors.js";
import { PrismaSchoolApprovalRepository } from "./school-approval.repository.js";
import { SchoolApprovalService } from "./school-approval.service.js";

const rollbackMarker = new Error("ROLL_BACK_SCHOOL_APPROVAL_INTEGRATION_TEST");

afterAll(async () => {
  await disconnectDatabase();
});

describe("school approval persistence", () => {
  it("requires an active recent platform session and two stored passkeys", async () => {
    let assertionsCompleted = false;

    try {
      await managementDatabase.$transaction(async (transaction) => {
        const now = new Date();
        const suffix = randomUUID().slice(0, 8);
        const platformEmail = `platform-approver-${suffix}@example.test`;
        const platformAdministrator = await transaction.user.create({
          data: {
            role: UserRole.PLATFORM_ADMIN,
            status: UserStatus.ACTIVE,
            email: platformEmail,
            normalizedEmail: platformEmail,
            passwordHash: "module-three-platform-password-hash",
            passwordChangedAt: now,
            emailVerifiedAt: now,
          },
        });
        await transaction.passkeyCredential.create({
          data: {
            userId: platformAdministrator.id,
            name: "First platform passkey",
            credentialId: randomBytes(32),
            publicKey: randomBytes(64),
          },
        });
        const secondPasskey = await transaction.passkeyCredential.create({
          data: {
            userId: platformAdministrator.id,
            name: "Second platform passkey",
            credentialId: randomBytes(32),
            publicKey: randomBytes(64),
          },
        });
        const session = await transaction.session.create({
          data: {
            userId: platformAdministrator.id,
            tokenHash: randomBytes(32),
            roleSnapshot: UserRole.PLATFORM_ADMIN,
            createdAt: now,
            lastActivityAt: now,
            passwordAuthenticatedAt: now,
            mfaAuthenticatedAt: now,
            idleExpiresAt: new Date(now.getTime() + 30 * 60_000),
            absoluteExpiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
          },
        });
        const school = await transaction.school.create({
          data: {
            name: "Module Three Approval School",
            slug: `module-three-approval-${suffix}`,
            status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
            timezone: "Africa/Lagos",
          },
        });
        const administratorEmail = `pending-admin-${suffix}@example.test`;
        const initialAdministrator = await transaction.user.create({
          data: {
            schoolId: school.id,
            role: UserRole.SCHOOL_ADMIN,
            status: UserStatus.PENDING_VERIFICATION,
            email: administratorEmail,
            normalizedEmail: administratorEmail,
            passwordHash: "module-three-school-admin-password-hash",
            passwordChangedAt: now,
            emailVerifiedAt: now,
          },
        });
        await transaction.school.update({
          where: { id: school.id },
          data: { initialAdministratorId: initialAdministrator.id },
        });
        const service = new SchoolApprovalService({
          now: () => now,
          repository: new PrismaSchoolApprovalRepository((operation) =>
            operation(transaction),
          ),
        });
        const approval = {
          actorUserId: platformAdministrator.id,
          sessionId: session.id,
          schoolId: school.id,
        };

        await transaction.passkeyCredential.delete({
          where: { id: secondPasskey.id },
        });

        await expect(service.approve(approval)).rejects.toBeInstanceOf(
          SchoolApprovalDeniedError,
        );

        await transaction.passkeyCredential.create({
          data: {
            userId: platformAdministrator.id,
            name: "Second platform passkey",
            credentialId: randomBytes(32),
            publicKey: randomBytes(64),
          },
        });
        await expect(service.approve(approval)).resolves.toEqual({
          schoolId: school.id,
        });
        await expect(service.approve(approval)).rejects.toBeInstanceOf(
          SchoolApprovalDeniedError,
        );

        const [approvedSchool, event] = await Promise.all([
          transaction.school.findUniqueOrThrow({ where: { id: school.id } }),
          transaction.securityEvent.findFirstOrThrow({
            where: {
              schoolId: school.id,
              eventType: "school.approved",
            },
          }),
        ]);
        expect(approvedSchool.status).toBe(SchoolStatus.ACTIVE);
        expect(event).toMatchObject({
          actorUserId: platformAdministrator.id,
          subjectUserId: initialAdministrator.id,
          sessionId: session.id,
          outcome: "SUCCESS",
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
