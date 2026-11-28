import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationMfaMethod } from "../../../generated/prisma/enums.js";
import { InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import { lockRecoverySubject, type RecoverySubject } from "./recovery-subject.repository.js";

export class AdministratorRecoveryRepository {
  constructor(private readonly runTransaction: SessionTransactionRunner = runSessionTransaction) {}

  async withAdministrator<T>(
    input: { flowId: string; schoolId: string | null },
    operation: (subject: RecoverySubject, transaction: Prisma.TransactionClient) => Promise<T | null>,
  ): Promise<T | null> {
    return this.runTransaction(input.schoolId, async (transaction) => {
      const subject = await lockRecoverySubject(transaction, { ...input, administrator: true });
      if (!subject) return null;

      try {
        return await operation(subject, transaction);
      } catch (error: unknown) {
        if (error instanceof InvalidAuthenticationChallengeError) return null;
        throw error;
      }
    });
  }
}

export async function recordRecoveryFactorRejection(
  transaction: Prisma.TransactionClient,
  subject: RecoverySubject,
  method: AuthenticationMfaMethod,
): Promise<null> {
  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "attempt_count" = "attempt_count" + 1
     WHERE "id" = ${subject.id}::uuid
       AND "consumed_at" IS NULL
       AND "attempt_count" < "max_attempts"
  `;
  await transaction.securityEvent.create({ data: {
    schoolId: subject.schoolId,
    subjectUserId: subject.userId,
    eventType: "authentication.recovery_factor_rejected",
    outcome: "FAILURE",
    metadata: { method },
  } });
  return null;
}

export const administratorRecoveryRepository = new AdministratorRecoveryRepository();
