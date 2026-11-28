import type { Prisma } from "../../../generated/prisma/client.js";
import { SchoolStatus } from "../../../generated/prisma/enums.js";
import type { AuthenticationMfaMethod, UserRole } from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { InvalidSessionError } from "../sessions/session.errors.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";

interface LockedSessionAccount {
  context: AuthenticatedRequestContext;
  email: string;
  passwordHash: string;
  checkedAt: Date;
}

export class AccountSessionRepository {
  constructor(private readonly runTransaction: SessionTransactionRunner = runSessionTransaction) {}

  async withActiveAccount<T>(
    context: AuthenticatedRequestContext,
    operation: (account: LockedSessionAccount, transaction: Prisma.TransactionClient) => Promise<T>,
    activeTransaction?: Prisma.TransactionClient,
  ): Promise<T> {
    return this.runTransaction(context.schoolId, async (transaction) => {
      const { userId, schoolId, role, sessionId } = context;
      if (schoolId !== null && await lockSchoolStatus(transaction, schoolId) !== SchoolStatus.ACTIVE) {
        throw new InvalidSessionError();
      }
      const [user] = await transaction.$queryRaw<{ email: string; passwordHash: string }[]>`
        SELECT "email", "password_hash" AS "passwordHash"
          FROM "users"
         WHERE "id" = ${userId}::uuid AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
           AND "role" = ${role}::"user_role" AND "status" = 'ACTIVE'
           AND "email_verified_at" IS NOT NULL AND "password_hash" IS NOT NULL
         FOR UPDATE
      `;
      if (!user) throw new InvalidSessionError();

      const [session] = await transaction.$queryRaw<{
        passwordAuthenticatedAt: Date;
        mfaAuthenticatedAt: Date | null;
        mfaMethod: AuthenticationMfaMethod | null;
        role: UserRole;
        idleExpiresAt: Date;
        absoluteExpiresAt: Date;
      }[]>`
        SELECT "password_authenticated_at" AS "passwordAuthenticatedAt",
               "mfa_authenticated_at" AS "mfaAuthenticatedAt", "mfa_method" AS "mfaMethod",
               "role_snapshot" AS "role", "idle_expires_at" AS "idleExpiresAt",
               "absolute_expires_at" AS "absoluteExpiresAt"
          FROM "sessions"
         WHERE "id" = ${sessionId}::uuid AND "user_id" = ${userId}::uuid
           AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid AND "revoked_at" IS NULL
         FOR UPDATE
      `;
      const checkedAt = new Date();
      if (!session || session.role !== role || session.idleExpiresAt <= checkedAt || session.absoluteExpiresAt <= checkedAt) {
        throw new InvalidSessionError();
      }

      return operation({
        ...user,
        checkedAt,
        context: {
          sessionId, userId, schoolId, role,
          passwordAuthenticatedAt: session.passwordAuthenticatedAt.toISOString(),
          mfaAuthenticatedAt: session.mfaAuthenticatedAt?.toISOString() ?? null,
          mfaMethod: session.mfaMethod,
        },
      }, transaction);
    }, activeTransaction);
  }
}

export const accountSessionRepository = new AccountSessionRepository();
