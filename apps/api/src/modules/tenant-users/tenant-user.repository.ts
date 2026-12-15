import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { ScopedResourceUnavailableError } from "../../shared/errors/http-errors.js";
import { InvalidAuthenticationChallengeError } from "../auth/challenges/authentication-challenge.service.js";
import {
  InvalidAccountActivationError,
  TenantUserInvitationDeniedError,
  TenantUserInvitationStepUpRequiredError,
} from "./tenant-user.errors.js";

const RECENT_AUTHENTICATION_MILLISECONDS = 10 * 60 * 1_000;
const MAXIMUM_CLOCK_LEEWAY_MILLISECONDS = 30 * 1_000;

export interface CreateInvitedTenantUserInput {
  actorUserId: string;
  sessionId: string;
  schoolId: string;
  userId: string;
  email: string;
  role: Exclude<UserRole, "PLATFORM_ADMIN">;
  username: string | null;
  createdAt: Date;
}

export interface TenantUserActivationContext {
  schoolId: string;
  schoolSlug: string;
  userId: string;
  email: string;
  role: Exclude<UserRole, "PLATFORM_ADMIN">;
  username?: string | null;
}

export interface TenantUserRepository {
  createInvited(
    input: CreateInvitedTenantUserInput,
    createActivation: (
      context: { schoolSlug: string },
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<void>;
  resendActivation(
    input: Omit<CreateInvitedTenantUserInput, "email" | "role" | "username">,
    queueActivation: (context: TenantUserActivationContext, transaction: Prisma.TransactionClient) => Promise<void>,
    authorizeTarget?: (transaction: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void>;
  activate(
    input: {
      schoolId: string;
      flowId: string;
      challengeId: string;
      passwordHash: string;
      activatedAt: Date;
    },
    consumeActivation: (
      context: TenantUserActivationContext,
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<TenantUserActivationContext & { status: UserStatus }>;
}

export type TenantUserTransactionRunner = <T>(
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

interface InvitationAuthorizationRow {
  actorRole: UserRole;
  actorStatus: UserStatus;
  actorSchoolId: string | null;
  sessionRole: UserRole;
  sessionSchoolId: string | null;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  passwordAuthenticatedAt: Date;
  mfaAuthenticatedAt: Date | null;
  revokedAt: Date | null;
  factorCount: number;
  schoolStatus: SchoolStatus;
  schoolSlug: string;
}

interface PendingActivationRow {
  schoolId: string;
  schoolSlug: string;
  schoolStatus: SchoolStatus;
  userId: string;
  email: string;
  role: UserRole;
  username: string | null;
  userStatus: UserStatus;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  flowPurpose: AuthenticationFlowPurpose;
  challengePurpose: AuthenticationChallengePurpose;
}

function isRecent(date: Date | null, now: Date): boolean {
  if (!date) {
    return false;
  }

  const age = now.getTime() - date.getTime();
  return (
    age >= -MAXIMUM_CLOCK_LEEWAY_MILLISECONDS &&
    age <= RECENT_AUTHENTICATION_MILLISECONDS
  );
}

async function lockInvitationAuthorization(
  transaction: Prisma.TransactionClient,
  input: Pick<CreateInvitedTenantUserInput, "schoolId" | "createdAt" | "actorUserId" | "sessionId">,
): Promise<InvitationAuthorizationRow> {
  if (await lockSchoolStatus(transaction, input.schoolId) !== SchoolStatus.ACTIVE) {
    throw new TenantUserInvitationDeniedError();
  }
  const rows = await transaction.$queryRaw<InvitationAuthorizationRow[]>`
    SELECT
      actor."role" AS "actorRole",
      actor."status" AS "actorStatus",
      actor."school_id" AS "actorSchoolId",
      session."role_snapshot" AS "sessionRole",
      session."school_id" AS "sessionSchoolId",
      session."idle_expires_at" AS "idleExpiresAt",
      session."absolute_expires_at" AS "absoluteExpiresAt",
      session."password_authenticated_at" AS "passwordAuthenticatedAt",
      session."mfa_authenticated_at" AS "mfaAuthenticatedAt",
      session."revoked_at" AS "revokedAt",
      (
        SELECT COUNT(*)::integer
          FROM (
            SELECT passkey."id"
              FROM "passkey_credentials" AS passkey
             WHERE passkey."user_id" = actor."id"
               AND passkey."school_id" = school."id"
            UNION ALL
            SELECT totp."id"
              FROM "totp_credentials" AS totp
             WHERE totp."user_id" = actor."id"
               AND totp."school_id" = school."id"
               AND totp."confirmed_at" IS NOT NULL
          ) AS factor
      ) AS "factorCount",
      school."status" AS "schoolStatus",
      school."slug" AS "schoolSlug"
    FROM "users" AS actor
    JOIN "sessions" AS session
      ON session."user_id" = actor."id"
    JOIN "schools" AS school
      ON school."id" = ${input.schoolId}::uuid
    WHERE actor."id" = ${input.actorUserId}::uuid
      AND session."id" = ${input.sessionId}::uuid
    FOR UPDATE OF actor, session
  `;
  const authorization = rows[0];

  if (
    !authorization ||
    authorization.actorRole !== UserRole.SCHOOL_ADMIN ||
    authorization.actorStatus !== UserStatus.ACTIVE ||
    authorization.actorSchoolId !== input.schoolId ||
    authorization.sessionRole !== UserRole.SCHOOL_ADMIN ||
    authorization.sessionSchoolId !== input.schoolId ||
    authorization.revokedAt !== null ||
    authorization.idleExpiresAt <= input.createdAt ||
    authorization.absoluteExpiresAt <= input.createdAt ||
    authorization.schoolStatus !== SchoolStatus.ACTIVE
  ) {
    throw new TenantUserInvitationDeniedError();
  }

  return authorization;
}

function assertInvitationStepUp(authorization: InvitationAuthorizationRow, targetRole: UserRole, at: Date): void {
  if (targetRole !== UserRole.SCHOOL_ADMIN) return;
  if (
    !isRecent(authorization.passwordAuthenticatedAt, at) ||
    !isRecent(authorization.mfaAuthenticatedAt, at) ||
    (authorization.mfaAuthenticatedAt?.getTime() ?? 0) < authorization.passwordAuthenticatedAt.getTime()
  ) {
    throw new TenantUserInvitationStepUpRequiredError();
  }
  if (authorization.factorCount < 1) {
    throw new TenantUserInvitationDeniedError();
  }
}

export class PrismaTenantUserRepository implements TenantUserRepository {
  constructor(
    private readonly runTransaction?: TenantUserTransactionRunner,
  ) {}

  private runForSchool<T>(schoolId: string, operation: (transaction: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.runTransaction ? this.runTransaction(operation) : withTenantTransaction(schoolId, operation);
  }

  async createInvited(
    input: CreateInvitedTenantUserInput,
    createActivation: (
      context: { schoolSlug: string },
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<void> {
    await this.runForSchool(input.schoolId, async (transaction) => {
      const authorization = await lockInvitationAuthorization(
        transaction,
        input,
      );
      assertInvitationStepUp(authorization, input.role, input.createdAt);

      await transaction.user.create({
        data: {
          id: input.userId,
          schoolId: input.schoolId,
          role: input.role,
          status: UserStatus.INVITED,
          email: input.email,
          normalizedEmail: input.email,
          username: input.username,
          normalizedUsername: input.username,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });

      await createActivation(
        { schoolSlug: authorization.schoolSlug },
        transaction,
      );

      await transaction.securityEvent.create({
        data: {
          schoolId: input.schoolId,
          actorUserId: input.actorUserId,
          subjectUserId: input.userId,
          sessionId: input.sessionId,
          eventType: "tenant_user.invited",
          outcome: "SUCCESS",
          metadata: { targetRole: input.role },
          createdAt: input.createdAt,
        },
      });
    });
  }

  async resendActivation(
    input: Omit<CreateInvitedTenantUserInput, "email" | "role" | "username">,
    queueActivation: (context: TenantUserActivationContext, transaction: Prisma.TransactionClient) => Promise<void>,
    authorizeTarget?: (transaction: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    await this.runForSchool(input.schoolId, async (transaction) => {
      const authorization = await lockInvitationAuthorization(transaction, input);
      await authorizeTarget?.(transaction);
      const [target] = await transaction.$queryRaw<Pick<TenantUserActivationContext, "email" | "role">[]>`
        SELECT normalized_email AS email, role FROM public.users
         WHERE id = ${input.userId}::uuid AND school_id = ${input.schoolId}::uuid
           AND role <> 'PLATFORM_ADMIN' AND status = 'INVITED'
           AND password_hash IS NULL AND email_verified_at IS NULL
         FOR UPDATE
      `;
      if (!target) throw new ScopedResourceUnavailableError({ message: "The pending invitation was not found." });
      assertInvitationStepUp(authorization, target.role, input.createdAt);

      await queueActivation({
        ...target, schoolId: input.schoolId, schoolSlug: authorization.schoolSlug, userId: input.userId,
      }, transaction);
      await transaction.securityEvent.create({ data: {
        schoolId: input.schoolId, actorUserId: input.actorUserId, subjectUserId: input.userId, sessionId: input.sessionId,
        eventType: "tenant_user.activation_resent", outcome: "SUCCESS", createdAt: input.createdAt,
      } });
    });
  }

  async activate(
    input: {
      schoolId: string;
      flowId: string;
      challengeId: string;
      passwordHash: string;
      activatedAt: Date;
    },
    consumeActivation: (
      context: TenantUserActivationContext,
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<TenantUserActivationContext & { status: UserStatus }> {
    const result = await this.runForSchool(input.schoolId, async (transaction) => {
      if (await lockSchoolStatus(transaction, input.schoolId) !== SchoolStatus.ACTIVE) {
        throw new InvalidAccountActivationError();
      }
      const rows = await transaction.$queryRaw<PendingActivationRow[]>`
        SELECT
          school."id" AS "schoolId",
          school."slug" AS "schoolSlug",
          school."status" AS "schoolStatus",
          invited_user."id" AS "userId",
          invited_user."normalized_email" AS "email",
          invited_user."role",
          invited_user."username",
          invited_user."status" AS "userStatus",
          invited_user."password_hash" AS "passwordHash",
          invited_user."email_verified_at" AS "emailVerifiedAt",
          flow."purpose" AS "flowPurpose",
          challenge."purpose" AS "challengePurpose"
        FROM "authentication_flows" AS flow
        JOIN "authentication_challenges" AS challenge
          ON challenge."flow_id" = flow."id"
        JOIN "users" AS invited_user
          ON invited_user."id" = flow."user_id"
        JOIN "schools" AS school
          ON school."id" = flow."school_id"
        WHERE flow."id" = ${input.flowId}::uuid
          AND challenge."id" = ${input.challengeId}::uuid
          AND school."id" = ${input.schoolId}::uuid
        FOR UPDATE OF invited_user
      `;
      const row = rows[0];

      if (
        !row ||
        row.schoolStatus !== SchoolStatus.ACTIVE ||
        row.role === UserRole.PLATFORM_ADMIN ||
        row.userStatus !== UserStatus.INVITED ||
        row.passwordHash !== null ||
        row.emailVerifiedAt !== null ||
        row.flowPurpose !== AuthenticationFlowPurpose.ACCOUNT_ACTIVATION ||
        row.challengePurpose !==
          AuthenticationChallengePurpose.ACCOUNT_ACTIVATION
      ) {
        throw new InvalidAccountActivationError();
      }

      const context: TenantUserActivationContext = {
        schoolId: row.schoolId,
        schoolSlug: row.schoolSlug,
        userId: row.userId,
        email: row.email,
        role: row.role,
        username: row.username,
      };

      try {
        await consumeActivation(context, transaction);
      } catch (error: unknown) {
        if (error instanceof InvalidAuthenticationChallengeError) {
          // Commit any failed-attempt counter before returning the denial.
          return null;
        }
        throw error;
      }

      const status =
        row.role === UserRole.SCHOOL_ADMIN
          ? UserStatus.PENDING_VERIFICATION
          : UserStatus.ACTIVE;
      const updated = await transaction.user.updateMany({
        where: {
          id: row.userId,
          schoolId: row.schoolId,
          status: UserStatus.INVITED,
          passwordHash: null,
          emailVerifiedAt: null,
        },
        data: {
          status,
          passwordHash: input.passwordHash,
          passwordChangedAt: input.activatedAt,
          emailVerifiedAt: input.activatedAt,
          updatedAt: input.activatedAt,
        },
      });

      if (updated.count !== 1) {
        throw new InvalidAccountActivationError();
      }

      await transaction.securityEvent.create({
        data: {
          schoolId: row.schoolId,
          subjectUserId: row.userId,
          eventType: "tenant_user.activated",
          outcome: "SUCCESS",
          metadata: { role: row.role, requiresMfaEnrollment: status !== UserStatus.ACTIVE },
          createdAt: input.activatedAt,
        },
      });

      return Object.freeze({ ...context, status });
    });

    if (!result) {
      throw new InvalidAccountActivationError();
    }
    return result;
  }
}

export const tenantUserRepository = new PrismaTenantUserRepository();
