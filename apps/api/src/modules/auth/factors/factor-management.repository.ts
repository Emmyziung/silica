import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import {
  SESSION_REVOCATION_REASONS,
} from "../sessions/session.constants.js";
import { revokeOtherSessionRecords } from "../sessions/session.repository.write.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import { sessionService } from "../sessions/session.service.js";
import type {
  AuthenticatedRequestContext,
  IssuedSession,
} from "../sessions/session.types.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import { replaceRecoveryCodes } from "../recovery-codes/recovery-code.repository.js";

export interface FactorSummary {
  passkeys: readonly {
    id: string;
    name: string;
    transports: readonly string[];
    deviceType: string | null;
    backedUp: boolean;
    createdAt: Date;
    lastUsedAt: Date | null;
  }[];
  totp: { confirmedAt: Date } | null;
  remainingRecoveryCodes: number;
}

interface LockedFactorAccount {
  userId: string;
  schoolId: string | null;
  role: UserRole;
}

type FactorTransactionOperation<T> = (
  account: LockedFactorAccount,
  transaction: Prisma.TransactionClient,
) => Promise<T>;

async function runFactorTransaction<T>(
  run: SessionTransactionRunner,
  context: AuthenticatedRequestContext,
  at: Date,
  operation: FactorTransactionOperation<T>,
): Promise<T> {
  return run(context.schoolId, async (transaction) => {
    if (
      context.schoolId !== null &&
      (await lockSchoolStatus(transaction, context.schoolId)) !== SchoolStatus.ACTIVE
    ) {
      throw new FactorOperationDeniedError();
    }

    const rows = await transaction.$queryRaw<{
      userId: string;
      schoolId: string | null;
      role: UserRole;
      status: UserStatus;
      roleSnapshot: UserRole;
      revokedAt: Date | null;
      idleExpiresAt: Date;
      absoluteExpiresAt: Date;
    }[]>`
      SELECT actor."id" AS "userId", actor."school_id" AS "schoolId",
        actor."role", actor."status", session."role_snapshot" AS "roleSnapshot",
        session."revoked_at" AS "revokedAt",
        session."idle_expires_at" AS "idleExpiresAt",
        session."absolute_expires_at" AS "absoluteExpiresAt"
      FROM "sessions" AS session
      JOIN "users" AS actor ON actor."id" = session."user_id"
      WHERE session."id" = ${context.sessionId}::uuid
      FOR UPDATE OF session, actor
    `;
    const account = rows[0];

    if (
      !account ||
      account.userId !== context.userId ||
      account.schoolId !== context.schoolId ||
      account.role !== context.role ||
      account.roleSnapshot !== context.role ||
      account.status !== UserStatus.ACTIVE ||
      account.revokedAt !== null ||
      account.idleExpiresAt <= at ||
      account.absoluteExpiresAt <= at ||
      (account.role !== UserRole.PLATFORM_ADMIN &&
        account.role !== UserRole.SCHOOL_ADMIN)
    ) {
      throw new FactorOperationDeniedError();
    }

    return operation(account, transaction);
  });
}

async function rotateAfterFactorChange(
  transaction: Prisma.TransactionClient,
  context: AuthenticatedRequestContext,
  changedAt: Date,
): Promise<IssuedSession> {
  await transaction.$executeRaw`
    UPDATE "authentication_challenges" AS challenge
       SET "consumed_at" = GREATEST(challenge."created_at", ${changedAt})
      FROM "authentication_flows" AS flow
     WHERE challenge."flow_id" = flow."id"
       AND flow."user_id" = ${context.userId}::uuid
       AND flow."school_id" IS NOT DISTINCT FROM ${context.schoolId}::uuid
       AND challenge."consumed_at" IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "consumed_at" = GREATEST("created_at", ${changedAt})
     WHERE "user_id" = ${context.userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${context.schoolId}::uuid
       AND "consumed_at" IS NULL
  `;
  await revokeOtherSessionRecords(
    transaction,
    context,
    changedAt,
    SESSION_REVOCATION_REASONS.SECURITY_CREDENTIAL_CHANGED,
  );

  return sessionService.rotate(
    context,
    {
      passwordAuthenticatedAt: new Date(context.passwordAuthenticatedAt),
      mfaAuthenticatedAt: context.mfaAuthenticatedAt
        ? new Date(context.mfaAuthenticatedAt)
        : null,
      mfaMethod: context.mfaMethod,
    },
    transaction,
  );
}

export class FactorManagementRepository {
  constructor(
    private readonly runTransaction: SessionTransactionRunner = runSessionTransaction,
  ) {}

  async beginEnrollment<T>(
    context: AuthenticatedRequestContext,
    at: Date,
    issue: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return runFactorTransaction(this.runTransaction, context, at, (_, transaction) =>
      issue(transaction),
    );
  }

  async list(context: AuthenticatedRequestContext): Promise<FactorSummary> {
    return runFactorTransaction(this.runTransaction, context, new Date(), async (account, transaction) => {
      const [passkeys, totp, remainingRecoveryCodes] = await Promise.all([
        transaction.passkeyCredential.findMany({
          where: { userId: account.userId, schoolId: account.schoolId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            name: true,
            transports: true,
            deviceType: true,
            backedUp: true,
            createdAt: true,
            lastUsedAt: true,
          },
        }),
        transaction.totpCredential.findFirst({
          where: {
            userId: account.userId,
            schoolId: account.schoolId,
            confirmedAt: { not: null },
          },
          select: { confirmedAt: true },
        }),
        transaction.recoveryCode.count({
          where: {
            userId: account.userId,
            schoolId: account.schoolId,
            usedAt: null,
          },
        }),
      ]);

      return Object.freeze({
        passkeys: Object.freeze(passkeys.map((passkey) => Object.freeze(passkey))),
        totp: totp?.confirmedAt
          ? Object.freeze({ confirmedAt: totp.confirmedAt })
          : null,
        remainingRecoveryCodes,
      });
    });
  }

  async removePasskey(
    context: AuthenticatedRequestContext,
    passkeyId: string,
    changedAt: Date,
  ): Promise<IssuedSession> {
    return runFactorTransaction(this.runTransaction, context, changedAt, async (account, transaction) => {
      const [passkeys, confirmedTotp] = await Promise.all([
        transaction.passkeyCredential.findMany({
          where: { userId: account.userId, schoolId: account.schoolId },
          orderBy: { id: "asc" },
          select: { id: true },
        }),
        transaction.totpCredential.count({
          where: {
            userId: account.userId,
            schoolId: account.schoolId,
            confirmedAt: { not: null },
          },
        }),
      ]);
      const ownsTarget = passkeys.some(({ id }) => id === passkeyId);
      const remainingPasskeys = passkeys.length - 1;
      const requiredFactorsRemain = account.role === UserRole.PLATFORM_ADMIN
        ? remainingPasskeys >= 2
        : remainingPasskeys >= 1 || confirmedTotp >= 1;

      if (!ownsTarget || !requiredFactorsRemain) {
        throw new FactorOperationDeniedError();
      }

      await transaction.passkeyCredential.delete({ where: { id: passkeyId } });
      await transaction.securityEvent.create({
        data: {
          schoolId: account.schoolId,
          actorUserId: account.userId,
          subjectUserId: account.userId,
          sessionId: context.sessionId,
          eventType: "passkey.removed",
          outcome: "SUCCESS",
          createdAt: changedAt,
        },
      });

      return rotateAfterFactorChange(transaction, context, changedAt);
    });
  }

  async removeTotp(
    context: AuthenticatedRequestContext,
    changedAt: Date,
  ): Promise<IssuedSession> {
    return runFactorTransaction(this.runTransaction, context, changedAt, async (account, transaction) => {
      if (account.role !== UserRole.SCHOOL_ADMIN) {
        throw new FactorOperationDeniedError();
      }

      const passkeyCount = await transaction.passkeyCredential.count({
        where: { userId: account.userId, schoolId: account.schoolId },
      });

      if (passkeyCount < 1) {
        throw new FactorOperationDeniedError();
      }

      const deleted = await transaction.totpCredential.deleteMany({
        where: {
          userId: account.userId,
          schoolId: account.schoolId,
          confirmedAt: { not: null },
        },
      });

      if (deleted.count !== 1) {
        throw new FactorOperationDeniedError();
      }

      await transaction.securityEvent.create({
        data: {
          schoolId: account.schoolId,
          actorUserId: account.userId,
          subjectUserId: account.userId,
          sessionId: context.sessionId,
          eventType: "totp.removed",
          outcome: "SUCCESS",
          createdAt: changedAt,
        },
      });

      return rotateAfterFactorChange(transaction, context, changedAt);
    });
  }

  async regenerateRecoveryCodes(
    context: AuthenticatedRequestContext,
    changedAt: Date,
  ): Promise<{ codes: readonly string[]; session: IssuedSession }> {
    return runFactorTransaction(this.runTransaction, context, changedAt, async (account, transaction) => {
      const codes = await replaceRecoveryCodes(transaction, account, changedAt);
      const session = await rotateAfterFactorChange(
        transaction,
        context,
        changedAt,
      );

      return Object.freeze({ codes, session });
    });
  }
}

export const factorManagementRepository = new FactorManagementRepository();
