import type { Prisma } from "../../../generated/prisma/client.js";
import { AuthenticationFlowPurpose, SchoolStatus } from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { AUTHENTICATION_COOLDOWN_MS } from "../rate-limits/authentication-cooldown.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";

export type RecoveryScope = { schoolId: null } | { schoolId: string; schoolSlug: string };

interface RecoveryRecipient {
  id: string;
  email: string;
}

export class RecoveryRequestRepository {
  constructor(private readonly runTransaction: SessionTransactionRunner = runSessionTransaction) {}

  async request(
    scope: RecoveryScope,
    normalizedEmail: string,
    now: Date,
    enqueue: (recipient: RecoveryRecipient, transaction: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    return this.runTransaction(scope.schoolId, async (transaction) => {
      if (
        scope.schoolId !== null &&
        (await lockSchoolStatus(transaction, scope.schoolId)) !== SchoolStatus.ACTIVE
      ) {
        return;
      }

      const [recipient] = await transaction.$queryRaw<RecoveryRecipient[]>`
        SELECT actor."id", actor."normalized_email" AS "email"
          FROM "users" AS actor
         WHERE actor."school_id" IS NOT DISTINCT FROM ${scope.schoolId}::uuid
           AND actor."normalized_email" = ${normalizedEmail}
           AND actor."status" = 'ACTIVE'
           AND actor."email_verified_at" IS NOT NULL
           AND actor."password_hash" IS NOT NULL
           AND (
             (${scope.schoolId}::uuid IS NULL AND actor."role" = 'PLATFORM_ADMIN')
             OR (${scope.schoolId}::uuid IS NOT NULL AND actor."role" IN ('SCHOOL_ADMIN', 'TEACHER', 'STUDENT', 'GUARDIAN'))
           )
         FOR UPDATE OF actor
      `;

      if (!recipient) {
        return;
      }

      const recentlyRequested = await transaction.authenticationFlow.findFirst({
        where: {
          userId: recipient.id,
          schoolId: scope.schoolId,
          purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
          createdAt: { gt: new Date(now.getTime() - AUTHENTICATION_COOLDOWN_MS) },
        },
        select: { id: true },
      });
      if (!recentlyRequested) {
        await enqueue(recipient, transaction);
      }
    });
  }
}

export const recoveryRequestRepository = new RecoveryRequestRepository();
