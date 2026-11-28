import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import type {
  LockedLoginAccount,
  LoginCredential,
  LoginResult,
} from "./login.types.js";

export interface CompletePasswordLoginInput {
  credential: LoginCredential;
  authenticatedAt: Date;
}

export type PasswordLoginCompletion = (
  account: LockedLoginAccount,
  transaction: Prisma.TransactionClient,
) => Promise<LoginResult | null>;

export interface LoginRepository {
  findCredential(
    schoolId: string | null,
    identifier: string,
  ): Promise<LoginCredential | null>;
  recordRejected(
    schoolId: string | null,
    credential: LoginCredential | null,
    rejectedAt: Date,
  ): Promise<void>;
  completeAfterPassword(
    input: CompletePasswordLoginInput,
    completion: PasswordLoginCompletion,
  ): Promise<LoginResult | null>;
}

export type LoginTransactionRunner = <T>(
  schoolId: string | null,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

const runLoginTransaction: LoginTransactionRunner = (schoolId, operation) =>
  schoolId === null
    ? managementDatabase.$transaction(operation)
    : withTenantTransaction(schoolId, operation);

function sameTimestamp(first: Date | null, second: Date | null): boolean {
  return first?.getTime() === second?.getTime();
}

function accountStatusPermitsLogin(account: LockedLoginAccount): boolean {
  if (account.role === UserRole.SCHOOL_ADMIN) {
    return (
      account.status === UserStatus.ACTIVE ||
      account.status === UserStatus.PENDING_VERIFICATION
    );
  }

  return account.status === UserStatus.ACTIVE;
}

async function findCredential(
  transaction: Prisma.TransactionClient,
  schoolId: string | null,
  identifier: string,
): Promise<LoginCredential | null> {
  return transaction.user.findFirst({
    where: schoolId === null
      ? {
          schoolId: null,
          role: UserRole.PLATFORM_ADMIN,
          normalizedEmail: identifier,
        }
      : {
          schoolId,
          OR: [
            {
              role: UserRole.STUDENT,
              normalizedUsername: identifier,
            },
            {
              role: { not: UserRole.STUDENT },
              normalizedEmail: identifier,
            },
          ],
        },
    select: {
      id: true,
      schoolId: true,
      role: true,
      status: true,
      passwordHash: true,
      passwordChangedAt: true,
    },
  }).then((credential) =>
    credential
      ? {
          userId: credential.id,
          schoolId: credential.schoolId,
          role: credential.role,
          status: credential.status,
          passwordHash: credential.passwordHash,
          passwordChangedAt: credential.passwordChangedAt,
        }
      : null,
  );
}

async function lockLoginAccount(
  transaction: Prisma.TransactionClient,
  credential: LoginCredential,
): Promise<LockedLoginAccount | null> {
  const rows = await transaction.$queryRaw<LockedLoginAccount[]>`
    SELECT
      actor."id" AS "userId",
      actor."school_id" AS "schoolId",
      actor."role",
      actor."status",
      actor."password_hash" AS "passwordHash",
      actor."password_changed_at" AS "passwordChangedAt",
      (SELECT COUNT(*)::integer FROM "passkey_credentials" AS passkey
        WHERE passkey."user_id" = actor."id"
          AND passkey."school_id" IS NOT DISTINCT FROM actor."school_id"
      ) AS "passkeyCount",
      EXISTS (SELECT 1 FROM "totp_credentials" AS totp
        WHERE totp."user_id" = actor."id"
          AND totp."school_id" IS NOT DISTINCT FROM actor."school_id"
          AND totp."confirmed_at" IS NOT NULL
      ) AS "hasConfirmedTotp",
      (SELECT COUNT(*)::integer FROM "recovery_codes" AS recovery
        WHERE recovery."user_id" = actor."id"
          AND recovery."school_id" IS NOT DISTINCT FROM actor."school_id"
          AND recovery."used_at" IS NULL
      ) AS "unusedRecoveryCodeCount"
    FROM "users" AS actor
    WHERE actor."id" = ${credential.userId}::uuid
      AND actor."school_id" IS NOT DISTINCT FROM ${credential.schoolId}::uuid
    FOR UPDATE OF actor
  `;

  return rows[0] ?? null;
}

async function schoolPermitsLogin(
  transaction: Prisma.TransactionClient,
  schoolId: string | null,
): Promise<boolean> {
  if (schoolId === null) {
    return true;
  }

  return (await lockSchoolStatus(transaction, schoolId)) === SchoolStatus.ACTIVE;
}

async function createAuthenticationEvent(
  transaction: Prisma.TransactionClient,
  input: {
    schoolId: string | null;
    subjectUserId: string | null;
    eventType: string;
    outcome: "FAILURE" | "SUCCESS";
    at: Date;
    metadata?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await transaction.securityEvent.create({
    data: {
      schoolId: input.schoolId,
      subjectUserId: input.subjectUserId,
      eventType: input.eventType,
      outcome: input.outcome,
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
      createdAt: input.at,
    },
  });
}

export class PrismaLoginRepository implements LoginRepository {
  constructor(
    private readonly runTransaction: LoginTransactionRunner =
      runLoginTransaction,
  ) {}

  async findCredential(
    schoolId: string | null,
    identifier: string,
  ): Promise<LoginCredential | null> {
    return this.runTransaction(schoolId, (transaction) =>
      findCredential(transaction, schoolId, identifier),
    );
  }

  async recordRejected(
    schoolId: string | null,
    credential: LoginCredential | null,
    rejectedAt: Date,
  ): Promise<void> {
    await this.runTransaction(schoolId, (transaction) =>
      createAuthenticationEvent(transaction, {
        schoolId,
        subjectUserId:
          credential?.schoolId === schoolId ? credential.userId : null,
        eventType: "authentication.password_rejected",
        outcome: "FAILURE",
        at: rejectedAt,
      }),
    );
  }

  async completeAfterPassword(
    input: CompletePasswordLoginInput,
    completion: PasswordLoginCompletion,
  ): Promise<LoginResult | null> {
    return this.runTransaction(input.credential.schoolId, async (transaction) => {
      const schoolIsActive = await schoolPermitsLogin(
        transaction,
        input.credential.schoolId,
      );
      const account = await lockLoginAccount(transaction, input.credential);
      const permitted =
        schoolIsActive && account !== null &&
        account.schoolId === input.credential.schoolId &&
        account.role === input.credential.role &&
        sameTimestamp(
          account.passwordChangedAt,
          input.credential.passwordChangedAt,
        ) &&
        account.passwordHash !== null &&
        accountStatusPermitsLogin(account);

      if (!permitted || !account) {
        await createAuthenticationEvent(transaction, {
          schoolId: input.credential.schoolId,
          subjectUserId: account?.userId ?? null,
          eventType: "authentication.password_rejected",
          outcome: "FAILURE",
          at: input.authenticatedAt,
        });
        return null;
      }

      const result = await completion(account, transaction);

      if (!result) {
        await createAuthenticationEvent(transaction, {
          schoolId: account.schoolId,
          subjectUserId: account.userId,
          eventType: "authentication.password_rejected",
          outcome: "FAILURE",
          at: input.authenticatedAt,
        });
        return null;
      }

      if (result.status === "AUTHENTICATED") {
        await transaction.user.update({
          where: { id: account.userId },
          data: { lastLoginAt: input.authenticatedAt },
        });
      }

      await createAuthenticationEvent(transaction, {
        schoolId: account.schoolId,
        subjectUserId: account.userId,
        eventType: "authentication.password_verified",
        outcome: "SUCCESS",
        at: input.authenticatedAt,
        metadata: { next: result.status, role: account.role },
      });

      return result;
    });
  }
}

export const loginRepository = new PrismaLoginRepository();
