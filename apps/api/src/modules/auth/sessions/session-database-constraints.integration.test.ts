import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";

afterAll(disconnectDatabase);

async function createUser(
  role: typeof UserRole.SCHOOL_ADMIN | typeof UserRole.TEACHER,
) {
  return managementDatabase.$transaction(async (transaction) => {
    const suffix = randomUUID().slice(0, 8);
    const school = await transaction.school.create({
      data: {
        name: "Session Constraint School",
        slug: `session-constraint-${suffix}`,
        status: SchoolStatus.ACTIVE,
        timezone: "Africa/Lagos",
      },
    });
    const email = `constraint-${suffix}@example.test`;
    const user = await transaction.user.create({
      data: {
        schoolId: school.id,
        role,
        status: UserStatus.ACTIVE,
        email,
        normalizedEmail: email,
        passwordHash: "module-four-constraint-hash",
        emailVerifiedAt: new Date(),
      },
    });

    return { school, user };
  });
}

describe("session database constraints", () => {
  it("rejects an active administrator session without a stored MFA factor", async () => {
    const { school, user } = await createUser(UserRole.SCHOOL_ADMIN);
    const now = new Date();

    await expect(
      managementDatabase.session.create({
        data: {
          userId: user.id,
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
      }),
    ).rejects.toThrow(/requires an enrolled factor/i);

    await managementDatabase.user.delete({ where: { id: user.id } });
    await managementDatabase.school.delete({ where: { id: school.id } });
  });

  it("rejects role-specific idle or absolute lifetimes beyond the maximum", async () => {
    const { school, user } = await createUser(UserRole.TEACHER);
    const now = new Date();

    await expect(
      managementDatabase.session.create({
        data: {
          userId: user.id,
          schoolId: school.id,
          tokenHash: randomBytes(32),
          roleSnapshot: UserRole.TEACHER,
          createdAt: now,
          lastActivityAt: now,
          passwordAuthenticatedAt: now,
          idleExpiresAt: new Date(now.getTime() + 60 * 60_000 + 1),
          absoluteExpiresAt: new Date(now.getTime() + 12 * 60 * 60_000),
        },
      }),
    ).rejects.toThrow(/sessions_role_lifetime/iu);

    await managementDatabase.user.delete({ where: { id: user.id } });
    await managementDatabase.school.delete({ where: { id: school.id } });
  });

  it("makes session identity immutable and revoked sessions irreversible", async () => {
    const { school, user } = await createUser(UserRole.TEACHER);
    const now = new Date();
    const session = await managementDatabase.session.create({
      data: {
        userId: user.id,
        schoolId: school.id,
        tokenHash: randomBytes(32),
        roleSnapshot: UserRole.TEACHER,
        createdAt: now,
        lastActivityAt: now,
        passwordAuthenticatedAt: now,
        idleExpiresAt: new Date(now.getTime() + 60 * 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 12 * 60 * 60_000),
      },
    });

    await expect(
      managementDatabase.session.update({
        where: { id: session.id },
        data: { tokenHash: randomBytes(32) },
      }),
    ).rejects.toThrow(/session identity is immutable/i);
    await managementDatabase.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date(), revocationReason: "TEST_REVOKED" },
    });
    await expect(
      managementDatabase.session.update({
        where: { id: session.id },
        data: { revokedAt: null, revocationReason: null },
      }),
    ).rejects.toThrow(/cannot be restored/i);

    await managementDatabase.session.delete({ where: { id: session.id } });
    await managementDatabase.user.delete({ where: { id: user.id } });
    await managementDatabase.school.delete({ where: { id: school.id } });
  });
});
