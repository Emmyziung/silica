import { randomUUID } from "node:crypto";

import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";

export async function createActiveSchoolAdministrator(
  transaction: Prisma.TransactionClient,
  label: string,
) {
  const suffix = randomUUID().slice(0, 8);
  const school = await transaction.school.create({
    data: {
      name: `${label} School`,
      slug: `${label.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}-${suffix}`,
      status: SchoolStatus.ACTIVE,
      timezone: "Africa/Lagos",
    },
  });
  const email = `${label.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}-${suffix}@example.test`;
  const user = await transaction.user.create({
    data: {
      schoolId: school.id,
      role: UserRole.SCHOOL_ADMIN,
      status: UserStatus.ACTIVE,
      email,
      normalizedEmail: email,
      passwordHash: "module-five-integration-test-password-hash",
      passwordChangedAt: new Date(),
      emailVerifiedAt: new Date(),
    },
  });

  return { school, user };
}
