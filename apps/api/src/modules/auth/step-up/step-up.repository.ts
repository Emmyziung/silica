import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";

export interface LockedStepUpAccount {
  userId: string;
  schoolId: string | null;
  role: UserRole;
  passwordHash: string | null;
  passkeyCount: number;
  hasConfirmedTotp: boolean;
  unusedRecoveryCodeCount: number;
}

export type StepUpCompletion<T> = (
  account: LockedStepUpAccount,
  transaction: Prisma.TransactionClient,
) => Promise<T>;

export interface StepUpRepository {
  complete<T>(
    context: AuthenticatedRequestContext,
    at: Date,
    operation: StepUpCompletion<T>,
  ): Promise<T | null>;
}

export class PrismaStepUpRepository implements StepUpRepository {
  constructor(
    private readonly runTransaction: SessionTransactionRunner = runSessionTransaction,
  ) {}

  async complete<T>(
    context: AuthenticatedRequestContext,
    at: Date,
    operation: StepUpCompletion<T>,
  ): Promise<T | null> {
    return this.runTransaction(context.schoolId, async (transaction) => {
      if (
        context.schoolId !== null &&
        (await lockSchoolStatus(transaction, context.schoolId)) !== SchoolStatus.ACTIVE
      ) {
        return null;
      }

      const rows = await transaction.$queryRaw<{
        userId: string;
        schoolId: string | null;
        role: UserRole;
        userStatus: UserStatus;
        passwordHash: string | null;
        sessionRole: UserRole;
        revokedAt: Date | null;
        idleExpiresAt: Date;
        absoluteExpiresAt: Date;
      }[]>`
        SELECT actor."id" AS "userId", actor."school_id" AS "schoolId",
          actor."role", actor."status" AS "userStatus",
          actor."password_hash" AS "passwordHash",
          session."role_snapshot" AS "sessionRole",
          session."revoked_at" AS "revokedAt",
          session."idle_expires_at" AS "idleExpiresAt",
          session."absolute_expires_at" AS "absoluteExpiresAt"
        FROM "sessions" AS session
        JOIN "users" AS actor ON actor."id" = session."user_id"
        WHERE session."id" = ${context.sessionId}::uuid
        FOR UPDATE OF session, actor
      `;
      const row = rows[0];
      const accountIsValid = row &&
        row.userId === context.userId &&
        row.schoolId === context.schoolId &&
        row.role === context.role &&
        row.sessionRole === context.role &&
        row.userStatus === UserStatus.ACTIVE &&
        row.revokedAt === null &&
        row.idleExpiresAt > at &&
        row.absoluteExpiresAt > at &&
        (row.role === UserRole.PLATFORM_ADMIN ||
          row.role === UserRole.SCHOOL_ADMIN);

      if (!row || !accountIsValid) {
        return null;
      }

      const [passkeyCount, confirmedTotpCount, unusedRecoveryCodeCount] =
        await Promise.all([
          transaction.passkeyCredential.count({
            where: { userId: row.userId, schoolId: row.schoolId },
          }),
          transaction.totpCredential.count({
            where: {
              userId: row.userId,
              schoolId: row.schoolId,
              confirmedAt: { not: null },
            },
          }),
          transaction.recoveryCode.count({
            where: { userId: row.userId, schoolId: row.schoolId, usedAt: null },
          }),
        ]);

      return operation(
        {
          userId: row.userId,
          schoolId: row.schoolId,
          role: row.role,
          passwordHash: row.passwordHash,
          passkeyCount,
          hasConfirmedTotp: confirmedTotpCount > 0,
          unusedRecoveryCodeCount,
        },
        transaction,
      );
    });
  }
}

export const stepUpRepository = new PrismaStepUpRepository();
