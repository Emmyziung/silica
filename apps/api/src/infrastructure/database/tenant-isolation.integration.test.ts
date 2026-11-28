import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { database, managementDatabase } from "./client.js";
import { disconnectDatabase } from "./lifecycle.js";
import { lockSchoolStatus } from "./school-auth-lock.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const schoolIds: string[] = [];
const userIds: string[] = [];

async function createSchoolAndAdministrator(label: string) {
  const suffix = randomUUID().slice(0, 8);
  const school = await managementDatabase.school.create({
    data: {
      name: `${label} School`,
      slug: `${label.toLowerCase()}-${suffix}`,
      status: SchoolStatus.ACTIVE,
      timezone: "Africa/Lagos",
    },
  });
  const user = await managementDatabase.user.create({
    data: {
      schoolId: school.id,
      role: UserRole.SCHOOL_ADMIN,
      status: UserStatus.ACTIVE,
      email: `${label.toLowerCase()}-${suffix}@example.test`,
      normalizedEmail: `${label.toLowerCase()}-${suffix}@example.test`,
      passwordHash: "module-one-integration-test-hash",
      emailVerifiedAt: new Date(),
    },
  });

  schoolIds.push(school.id);
  userIds.push(user.id);

  return { school, user };
}

afterAll(async () => {
  if (userIds.length > 0) {
    await managementDatabase.user.deleteMany({
      where: { id: { in: userIds } },
    });
  }

  if (schoolIds.length > 0) {
    await managementDatabase.school.deleteMany({
      where: { id: { in: schoolIds } },
    });
  }

  await disconnectDatabase();
});

describe("PostgreSQL tenant isolation", () => {
  it("allows the tenant role to lock only its resolved school while school writes remain restricted", async () => {
    const own = await createSchoolAndAdministrator("SchoolLockOwn");
    const other = await createSchoolAndAdministrator("SchoolLockOther");

    await withTenantTransaction(own.school.id, async (transaction) => {
      await expect(lockSchoolStatus(transaction, own.school.id)).resolves.toBe(
        SchoolStatus.ACTIVE,
      );
      await expect(lockSchoolStatus(transaction, other.school.id)).resolves.toBeNull();
      const [privileges] = await transaction.$queryRaw<{ canUpdate: boolean }[]>`
        SELECT has_table_privilege(current_user, 'public.schools', 'UPDATE') AS "canUpdate"
      `;
      expect(privileges?.canUpdate).toBe(false);
    });
    await expect(lockSchoolStatus(database, own.school.id)).resolves.toBeNull();
  });

  it("filters an unscoped user query for each tenant and allows cross-school management", async () => {
    const schoolA = await createSchoolAndAdministrator("Alpha");
    const schoolB = await createSchoolAndAdministrator("Beta");

    const visibleToA = await withTenantTransaction(
      schoolA.school.id,
      (transaction) => transaction.user.findMany({ select: { id: true } }),
    );
    const visibleToB = await withTenantTransaction(
      schoolB.school.id,
      (transaction) => transaction.user.findMany({ select: { id: true } }),
    );

    expect(visibleToA).toEqual([{ id: schoolA.user.id }]);
    expect(visibleToB).toEqual([{ id: schoolB.user.id }]);
    await expect(
      database.user.findMany({ select: { id: true } }),
    ).resolves.toEqual([]);
    const visibleToManagement = await managementDatabase.user.findMany({ select: { id: true } });
    expect(visibleToManagement).toEqual(expect.arrayContaining([
      { id: schoolA.user.id },
      { id: schoolB.user.id },
    ]));
  });

  it("rejects an explicit cross-tenant insert", async () => {
    const schoolA = await createSchoolAndAdministrator("Gamma");
    const schoolB = await createSchoolAndAdministrator("Delta");
    const email = `cross-tenant-${randomUUID()}@example.test`;

    await expect(
      withTenantTransaction(schoolA.school.id, (transaction) =>
        transaction.user.create({
          data: {
            schoolId: schoolB.school.id,
            role: UserRole.TEACHER,
            status: UserStatus.INVITED,
            email,
            normalizedEmail: email,
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("rejects child authentication records with a mismatched school", async () => {
    const schoolA = await createSchoolAndAdministrator("Epsilon");
    const schoolB = await createSchoolAndAdministrator("Zeta");
    const now = new Date();
    const teacherEmail = `scope-teacher-${randomUUID()}@example.test`;
    const teacher = await managementDatabase.user.create({
      data: {
        schoolId: schoolA.school.id,
        role: UserRole.TEACHER,
        status: UserStatus.ACTIVE,
        email: teacherEmail,
        normalizedEmail: teacherEmail,
        passwordHash: "tenant-isolation-test-hash",
        emailVerifiedAt: now,
      },
    });
    userIds.push(teacher.id);

    await expect(
      managementDatabase.session.create({
        data: {
          userId: teacher.id,
          schoolId: schoolB.school.id,
          tokenHash: randomBytes(32),
          roleSnapshot: UserRole.TEACHER,
          passwordAuthenticatedAt: now,
          idleExpiresAt: new Date(now.getTime() + 60 * 60_000),
          absoluteExpiresAt: new Date(now.getTime() + 12 * 60 * 60_000),
        },
      }),
    ).rejects.toThrow(/school scope/i);
  });

  it("enforces tenant-aware identity uniqueness", async () => {
    const schoolA = await createSchoolAndAdministrator("Theta");
    const schoolB = await createSchoolAndAdministrator("Iota");
    const sharedEmail = `shared-${randomUUID()}@example.test`;
    const userA = await managementDatabase.user.create({
      data: {
        schoolId: schoolA.school.id,
        role: UserRole.TEACHER,
        email: sharedEmail,
        normalizedEmail: sharedEmail,
      },
    });
    const userB = await managementDatabase.user.create({
      data: {
        schoolId: schoolB.school.id,
        role: UserRole.TEACHER,
        email: sharedEmail,
        normalizedEmail: sharedEmail,
      },
    });

    userIds.push(userA.id, userB.id);

    await expect(
      managementDatabase.user.create({
        data: {
          schoolId: schoolA.school.id,
          role: UserRole.TEACHER,
          email: sharedEmail,
          normalizedEmail: sharedEmail,
        },
      }),
    ).rejects.toThrow();
  });

  it("enforces role, school, and student-username invariants", async () => {
    const { school } = await createSchoolAndAdministrator("Kappa");
    const platformEmail = `invalid-platform-${randomUUID()}@example.test`;

    await expect(
      managementDatabase.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.PLATFORM_ADMIN,
          email: platformEmail,
          normalizedEmail: platformEmail,
        },
      }),
    ).rejects.toThrow();

    const studentEmail = `student-without-username-${randomUUID()}@example.test`;

    await expect(
      managementDatabase.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.STUDENT,
          email: studentEmail,
          normalizedEmail: studentEmail,
        },
      }),
    ).rejects.toThrow();

    const teacherEmail = `teacher-without-school-${randomUUID()}@example.test`;

    await expect(
      managementDatabase.user.create({
        data: {
          role: UserRole.TEACHER,
          email: teacherEmail,
          normalizedEmail: teacherEmail,
        },
      }),
    ).rejects.toThrow();
  });

  it("keeps security events append-only for runtime roles", async () => {
    const { school, user } = await createSchoolAndAdministrator("Eta");
    await expect(
      withTenantTransaction(school.id, async (transaction) => {
        const event = await transaction.securityEvent.create({
          data: {
            schoolId: school.id,
            actorUserId: user.id,
            subjectUserId: user.id,
            eventType: "module_one.rls_verified",
            outcome: "SUCCESS",
          },
        });

        return transaction.securityEvent.update({
          where: { id: event.id },
          data: { outcome: "ALTERED" },
        });
      }),
    ).rejects.toThrow();
  });
});
