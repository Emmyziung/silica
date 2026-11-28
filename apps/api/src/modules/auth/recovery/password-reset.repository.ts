import type { Prisma } from "../../../generated/prisma/client.js";
import { InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import { applyPasswordReset } from "./password-reset.write.js";
import { lockRecoverySubject, type RecoverySubject } from "./recovery-subject.repository.js";

interface PasswordResetInput {
  flowId: string;
  schoolId: string;
  passwordHash: string;
}

export class PasswordResetRepository {
  constructor(private readonly runTransaction: SessionTransactionRunner = runSessionTransaction) {}

  async reset(
    input: PasswordResetInput,
    verify: (subject: RecoverySubject, transaction: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean> {
    return this.runTransaction(input.schoolId, async (transaction) => {
      const subject = await lockRecoverySubject(transaction, { ...input, administrator: false });
      if (!subject) return false;

      try {
        await verify(subject, transaction);
      } catch (error: unknown) {
        if (error instanceof InvalidAuthenticationChallengeError) {
          return false; // Commit rejected-attempt accounting.
        }
        throw error;
      }

      await applyPasswordReset(transaction, subject, input.passwordHash, "EMAIL_TOKEN");
      return true;
    });
  }
}

export const passwordResetRepository = new PasswordResetRepository();
