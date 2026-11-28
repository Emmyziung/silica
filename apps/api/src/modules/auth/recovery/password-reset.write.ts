import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationMfaMethod } from "../../../generated/prisma/enums.js";
import { invalidateAuthenticationProofs } from "../flows/invalidate-authentication-proofs.js";
import { SESSION_REVOCATION_REASONS } from "../sessions/session.constants.js";
import { revokeSubjectSessions } from "../sessions/session.repository.write.js";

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
  const revokedSessions = await revokeSubjectSessions(
    transaction, subject, resetAt, SESSION_REVOCATION_REASONS.PASSWORD_RESET,
  );
  await invalidateAuthenticationProofs(transaction, subject, resetAt);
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
