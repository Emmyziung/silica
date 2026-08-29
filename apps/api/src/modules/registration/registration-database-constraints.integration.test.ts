import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  EmailOutboxKind,
  EmailOutboxStatus,
  SchoolStatus,
  UserRole,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";

afterAll(async () => {
  await disconnectDatabase();
});

describe("Module 3 database invariants", () => {
  it("rejects an initial administrator from the wrong role", async () => {
    await expect(
      managementDatabase.$transaction(async (transaction) => {
        const suffix = randomUUID().slice(0, 8);
        const school = await transaction.school.create({
          data: {
            name: "Invalid Initial Administrator School",
            slug: `invalid-initial-administrator-${suffix}`,
            status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
            timezone: "Africa/Lagos",
          },
        });
        const email = `teacher-${suffix}@example.test`;
        const teacher = await transaction.user.create({
          data: {
            schoolId: school.id,
            role: UserRole.TEACHER,
            email,
            normalizedEmail: email,
          },
        });

        await transaction.school.update({
          where: { id: school.id },
          data: { initialAdministratorId: teacher.id },
        });
      }),
    ).rejects.toThrow(/initial administrator/i);
  });

  it("prevents demoting or moving a designated initial administrator", async () => {
    await expect(
      managementDatabase.$transaction(async (transaction) => {
        const suffix = randomUUID().slice(0, 8);
        const school = await transaction.school.create({
          data: {
            name: "Protected Initial Administrator School",
            slug: `protected-initial-administrator-${suffix}`,
            status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
            timezone: "Africa/Lagos",
          },
        });
        const email = `administrator-${suffix}@example.test`;
        const administrator = await transaction.user.create({
          data: {
            schoolId: school.id,
            role: UserRole.SCHOOL_ADMIN,
            email,
            normalizedEmail: email,
          },
        });
        await transaction.school.update({
          where: { id: school.id },
          data: { initialAdministratorId: administrator.id },
        });

        await transaction.user.update({
          where: { id: administrator.id },
          data: { role: UserRole.TEACHER },
        });
      }),
    ).rejects.toThrow(/initial administrator/i);
  });

  it("rejects malformed encryption material and impossible outbox states", async () => {
    const base = {
      kind: EmailOutboxKind.SECURITY_ALERT,
      recipientEmail: "security@example.test",
      templateAlias: "security-alert",
      encryptedTemplateModel: randomBytes(32),
      encryptionKeyVersion: "v1",
      encryptionTag: randomBytes(16),
    };

    await expect(
      managementDatabase.emailOutboxMessage.create({
        data: {
          ...base,
          encryptionNonce: randomBytes(8),
        },
      }),
    ).rejects.toThrow();

    await expect(
      managementDatabase.emailOutboxMessage.create({
        data: {
          ...base,
          encryptionNonce: randomBytes(12),
          status: EmailOutboxStatus.PROCESSING,
          processingStartedAt: null,
        },
      }),
    ).rejects.toThrow();
  });
});
