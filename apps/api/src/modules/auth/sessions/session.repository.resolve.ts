import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import {
  SESSION_IDLE_LIFETIME_MILLISECONDS,
  SESSION_REVOCATION_REASONS,
} from "./session.constants.js";
import type {
  LockedSessionRow,
  ResolveSessionInput,
} from "./session.repository.types.js";
import { revokeSessionRecord } from "./session.repository.write.js";
import type { AuthenticatedRequestContext } from "./session.types.js";

// Session resolution updates non-key columns. These locks still serialize account
// and session changes while allowing audit events to reference both rows.
async function lockedPlatformSession(
  transaction: Prisma.TransactionClient,
  input: ResolveSessionInput,
): Promise<LockedSessionRow | undefined> {
  const rows = await transaction.$queryRaw<LockedSessionRow[]>`
    SELECT
      session."id", session."user_id" AS "userId",
      session."school_id" AS "schoolId", session."role_snapshot" AS "role",
      actor."role" AS "userRole", actor."status" AS "userStatus",
      NULL::"school_status" AS "schoolStatus",
      session."last_activity_at" AS "lastActivityAt",
      session."idle_expires_at" AS "idleExpiresAt",
      session."absolute_expires_at" AS "absoluteExpiresAt",
      session."password_authenticated_at" AS "passwordAuthenticatedAt",
      session."mfa_authenticated_at" AS "mfaAuthenticatedAt",
      session."mfa_method" AS "mfaMethod",
      session."revoked_at" AS "revokedAt",
      (SELECT COUNT(*)::integer FROM "passkey_credentials" AS passkey
        WHERE passkey."user_id" = actor."id" AND passkey."school_id" IS NULL
      ) AS "passkeyCount",
      false AS "hasConfirmedTotp"
    FROM "users" AS actor
    JOIN "sessions" AS session ON actor."id" = session."user_id"
    WHERE session."token_hash" = ${input.tokenDigest}
      AND session."school_id" IS NULL
    FOR NO KEY UPDATE OF actor, session
  `;

  return rows[0];
}

async function lockedTenantSession(
  transaction: Prisma.TransactionClient,
  input: ResolveSessionInput & { schoolId: string },
): Promise<LockedSessionRow | undefined> {
  const schoolStatus = await lockSchoolStatus(transaction, input.schoolId);
  const rows = await transaction.$queryRaw<LockedSessionRow[]>`
    SELECT
      session."id", session."user_id" AS "userId",
      session."school_id" AS "schoolId", session."role_snapshot" AS "role",
      actor."role" AS "userRole", actor."status" AS "userStatus",
      ${schoolStatus}::"school_status" AS "schoolStatus",
      session."last_activity_at" AS "lastActivityAt",
      session."idle_expires_at" AS "idleExpiresAt",
      session."absolute_expires_at" AS "absoluteExpiresAt",
      session."password_authenticated_at" AS "passwordAuthenticatedAt",
      session."mfa_authenticated_at" AS "mfaAuthenticatedAt",
      session."mfa_method" AS "mfaMethod",
      session."revoked_at" AS "revokedAt",
      (SELECT COUNT(*)::integer FROM "passkey_credentials" AS passkey
        WHERE passkey."user_id" = actor."id" AND passkey."school_id" = session."school_id"
      ) AS "passkeyCount",
      EXISTS (SELECT 1 FROM "totp_credentials" AS totp
        WHERE totp."user_id" = actor."id"
          AND totp."school_id" = session."school_id"
          AND totp."confirmed_at" IS NOT NULL
      ) AS "hasConfirmedTotp"
    FROM "users" AS actor
    JOIN "sessions" AS session ON actor."id" = session."user_id"
    WHERE session."token_hash" = ${input.tokenDigest}
      AND session."school_id" = ${input.schoolId}::uuid
    FOR NO KEY UPDATE OF actor, session
  `;

  return rows[0];
}

function securityStateIsValid(
  session: LockedSessionRow,
  expectedSchoolId: string | null,
): boolean {
  const factorsAreValid =
    session.role === UserRole.PLATFORM_ADMIN
      ? session.mfaAuthenticatedAt !== null &&
        (session.mfaMethod === AuthenticationMfaMethod.PASSKEY ||
          session.mfaMethod === AuthenticationMfaMethod.RECOVERY_CODE) &&
        session.passkeyCount >= 2
      : session.role === UserRole.SCHOOL_ADMIN
        ? session.mfaAuthenticatedAt !== null &&
          session.mfaMethod !== null &&
          (session.passkeyCount >= 1 || session.hasConfirmedTotp)
        : session.mfaAuthenticatedAt === null && session.mfaMethod === null;

  return (
    session.schoolId === expectedSchoolId &&
    session.role === session.userRole &&
    session.userStatus === UserStatus.ACTIVE &&
    (expectedSchoolId === null || session.schoolStatus === SchoolStatus.ACTIVE) &&
    factorsAreValid
  );
}

export async function resolveSessionRecord(
  transaction: Prisma.TransactionClient,
  input: ResolveSessionInput,
): Promise<AuthenticatedRequestContext | null> {
  const session = input.schoolId === null
    ? await lockedPlatformSession(transaction, input)
    : await lockedTenantSession(transaction, {
        ...input,
        schoolId: input.schoolId,
      });

  if (!session || session.revokedAt !== null) {
    return null;
  }

  if (
    session.idleExpiresAt <= input.resolvedAt ||
    session.absoluteExpiresAt <= input.resolvedAt
  ) {
    await revokeSessionRecord(
      transaction,
      session,
      input.resolvedAt,
      SESSION_REVOCATION_REASONS.EXPIRED,
    );
    return null;
  }

  if (!securityStateIsValid(session, input.schoolId)) {
    await revokeSessionRecord(
      transaction,
      session,
      input.resolvedAt,
      SESSION_REVOCATION_REASONS.SECURITY_STATE_CHANGED,
    );
    return null;
  }

  const activityAt = new Date(
    Math.max(session.lastActivityAt.getTime(), input.resolvedAt.getTime()),
  );
  const idleExpiresAt = new Date(
    Math.min(
      activityAt.getTime() + SESSION_IDLE_LIFETIME_MILLISECONDS[session.role],
      session.absoluteExpiresAt.getTime(),
    ),
  );

  await transaction.session.update({
    where: { id: session.id },
    data: { lastActivityAt: activityAt, idleExpiresAt },
  });

  return {
    sessionId: session.id,
    userId: session.userId,
    schoolId: session.schoolId,
    role: session.role,
    passwordAuthenticatedAt: session.passwordAuthenticatedAt.toISOString(),
    mfaAuthenticatedAt: session.mfaAuthenticatedAt?.toISOString() ?? null,
    mfaMethod: session.mfaMethod,
  };
}
