import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationMfaMethod } from "../../../generated/prisma/enums.js";

export async function applyPasswordReset(
  transaction: Prisma.TransactionClient,
  subject: { userId: string; schoolId: string | null },
  passwordHash: string,
  method: "EMAIL_TOKEN" | AuthenticationMfaMethod | "OPERATOR",
): Promise<void> {
  const resetAt = new Date();
  const { userId, schoolId } = subject;
  await transaction.user.update({
    where: { id: userId, schoolId },
    data: { passwordHash, passwordChangedAt: resetAt },
  });
  const revokedSessions = await transaction.$executeRaw`
    UPDATE "sessions"
       SET "revoked_at" = GREATEST("created_at", ${resetAt}), "revocation_reason" = 'PASSWORD_RESET'
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "revoked_at" IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE "authentication_challenges"
       SET "consumed_at" = GREATEST("created_at", ${resetAt})
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "consumed_at" IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "consumed_at" = GREATEST("created_at", ${resetAt})
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "consumed_at" IS NULL
  `;
  await transaction.securityEvent.create({
    data: {
      schoolId,
      subjectUserId: userId,
      eventType: "authentication.password_reset",
      outcome: "SUCCESS",
      metadata: { revokedSessions, method },
      createdAt: resetAt,
    },
  });
}
