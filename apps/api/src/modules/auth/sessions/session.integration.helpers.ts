import { randomUUID } from "node:crypto";

import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";

const ROLLBACK = new Error("ROLL_BACK_SESSION_INTEGRATION_TEST");

export async function inRolledBackTransaction(
  operation: (transaction: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  let completed = false;

  try {
    await managementDatabase.$transaction(async (transaction) => {
      await operation(transaction);
      completed = true;
      throw ROLLBACK;
    });
  } catch (error: unknown) {
    if (error !== ROLLBACK) {
      throw error;
    }
  }

  if (!completed) {
    throw new Error("The rolled-back integration assertions did not complete.");
  }
}

export async function createActiveTenantUser(
  transaction: Prisma.TransactionClient,
  label: string,
  role: typeof UserRole.TEACHER | typeof UserRole.STUDENT | typeof UserRole.GUARDIAN = UserRole.TEACHER,
) {
  const suffix = randomUUID().slice(0, 8);
  const school = await transaction.school.create({
    data: {
      name: `${label} Session School`,
      slug: `${label.toLowerCase()}-session-${suffix}`,
      status: SchoolStatus.ACTIVE,
      timezone: "Africa/Lagos",
    },
  });
  const email = `${label.toLowerCase()}-${suffix}@example.test`;
  const username = role === UserRole.STUDENT ? `student-${suffix}` : null;
  const user = await transaction.user.create({
    data: {
      schoolId: school.id,
      role,
      status: UserStatus.ACTIVE,
      email,
      normalizedEmail: email,
      username,
      normalizedUsername: username,
      passwordHash: "module-four-session-test-hash",
      passwordChangedAt: new Date(),
      emailVerifiedAt: new Date(),
    },
  });

  return { school, user };
}
