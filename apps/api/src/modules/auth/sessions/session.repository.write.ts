import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import {
  MAXIMUM_ACTIVE_SESSIONS_PER_USER,
  SESSION_REVOCATION_REASONS,
  type SessionRevocationReason,
} from "./session.constants.js";
import { SessionIssuanceDeniedError } from "./session.errors.js";
import type {
  CreateSessionRecordInput,
  LockedSubjectRow,
  SessionIdentity,
} from "./session.repository.types.js";

async function hasRequiredAdministratorFactors(
  transaction: Prisma.TransactionClient,
  userId: string,
  schoolId: string | null,
  role: UserRole,
): Promise<boolean> {
  if (role === UserRole.PLATFORM_ADMIN) {
    return (
      (await transaction.passkeyCredential.count({
        where: { userId, schoolId: null },
      })) >= 2
    );
  }

  if (role !== UserRole.SCHOOL_ADMIN || schoolId === null) {
    return true;
  }

  const [passkeys, totpCredentials] = await Promise.all([
    transaction.passkeyCredential.count({ where: { userId, schoolId } }),
    transaction.totpCredential.count({
      where: { userId, schoolId, confirmedAt: { not: null } },
    }),
  ]);

  return passkeys + totpCredentials >= 1;
}

async function assertSessionSubject(
  transaction: Prisma.TransactionClient,
  input: CreateSessionRecordInput,
): Promise<void> {
  const subjects = await transaction.$queryRaw<LockedSubjectRow[]>`
    SELECT "role", "school_id" AS "schoolId", "status"
      FROM "users"
     WHERE "id" = ${input.userId}::uuid
     FOR UPDATE
  `;
  const subject = subjects[0];
  const isAdministrator =
    input.role === UserRole.PLATFORM_ADMIN ||
    input.role === UserRole.SCHOOL_ADMIN;

  if (
    !subject ||
    subject.schoolId !== input.schoolId ||
    subject.role !== input.role ||
    subject.status !== UserStatus.ACTIVE ||
    (isAdministrator && input.mfaAuthenticatedAt === null) ||
    !(await hasRequiredAdministratorFactors(
      transaction,
      input.userId,
      input.schoolId,
      input.role,
    ))
  ) {
    throw new SessionIssuanceDeniedError();
  }

  if (input.schoolId !== null) {
    const school = await transaction.school.findUnique({
      where: { id: input.schoolId },
      select: { status: true },
    });

    if (school?.status !== SchoolStatus.ACTIVE) {
      throw new SessionIssuanceDeniedError();
    }
  }
}

async function revokeExcessSessions(
  transaction: Prisma.TransactionClient,
  input: CreateSessionRecordInput,
): Promise<void> {
  const activeSessions = await transaction.session.findMany({
    where: {
      userId: input.userId,
      schoolId: input.schoolId,
      revokedAt: null,
      idleExpiresAt: { gt: input.createdAt },
      absoluteExpiresAt: { gt: input.createdAt },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const revokedIds = activeSessions
    .slice(
      0,
      Math.max(0, activeSessions.length - MAXIMUM_ACTIVE_SESSIONS_PER_USER),
    )
    .map(({ id }) => id);

  if (revokedIds.length === 0) {
    return;
  }

  await transaction.session.updateMany({
    where: { id: { in: revokedIds }, revokedAt: null },
    data: {
      revokedAt: input.createdAt,
      revocationReason: SESSION_REVOCATION_REASONS.MAXIMUM_ACTIVE_SESSIONS,
    },
  });
  await transaction.securityEvent.createMany({
    data: revokedIds.map((sessionId) => ({
      schoolId: input.schoolId,
      actorUserId: input.userId,
      subjectUserId: input.userId,
      sessionId,
      eventType: "session.revoked",
      outcome: "SUCCESS",
      metadata: {
        reason: SESSION_REVOCATION_REASONS.MAXIMUM_ACTIVE_SESSIONS,
      },
      createdAt: input.createdAt,
    })),
  });
}

export async function createSessionRecord(
  transaction: Prisma.TransactionClient,
  input: CreateSessionRecordInput,
): Promise<void> {
  await assertSessionSubject(transaction, input);
  await transaction.session.create({
    data: {
      id: input.id,
      userId: input.userId,
      schoolId: input.schoolId,
      tokenHash: Uint8Array.from(input.tokenDigest),
      roleSnapshot: input.role,
      createdAt: input.createdAt,
      lastActivityAt: input.createdAt,
      idleExpiresAt: input.idleExpiresAt,
      absoluteExpiresAt: input.absoluteExpiresAt,
      passwordAuthenticatedAt: input.passwordAuthenticatedAt,
      mfaAuthenticatedAt: input.mfaAuthenticatedAt,
      mfaMethod: input.mfaMethod,
    },
  });

  await revokeExcessSessions(transaction, input);
  await transaction.securityEvent.create({
    data: {
      schoolId: input.schoolId,
      actorUserId: input.userId,
      subjectUserId: input.userId,
      sessionId: input.id,
      eventType: "session.created",
      outcome: "SUCCESS",
      metadata: { role: input.role },
      createdAt: input.createdAt,
    },
  });
}

export async function revokeSessionRecord(
  transaction: Prisma.TransactionClient,
  session: SessionIdentity,
  revokedAt: Date,
  reason: SessionRevocationReason,
): Promise<boolean> {
  const updated = await transaction.session.updateMany({
    where: { id: session.id, revokedAt: null },
    data: { revokedAt, revocationReason: reason },
  });

  if (updated.count === 1) {
    await transaction.securityEvent.create({
      data: {
        schoolId: session.schoolId,
        actorUserId: session.userId,
        subjectUserId: session.userId,
        sessionId: session.id,
        eventType: "session.revoked",
        outcome: "SUCCESS",
        metadata: { reason },
        createdAt: revokedAt,
      },
    });
  }

  return updated.count === 1;
}

export async function revokeOtherSessionRecords(
  transaction: Prisma.TransactionClient,
  current: { sessionId: string; userId: string; schoolId: string | null },
  revokedAt: Date,
  reason: SessionRevocationReason,
): Promise<number> {
  const sessions = await transaction.session.findMany({
    where: {
      userId: current.userId,
      schoolId: current.schoolId,
      id: { not: current.sessionId },
      revokedAt: null,
    },
    select: { id: true },
  });

  if (sessions.length === 0) {
    return 0;
  }

  const sessionIds = sessions.map(({ id }) => id);
  const updated = await transaction.session.updateMany({
    where: { id: { in: sessionIds }, revokedAt: null },
    data: { revokedAt, revocationReason: reason },
  });

  await transaction.securityEvent.createMany({
    data: sessionIds.map((sessionId) => ({
      schoolId: current.schoolId,
      actorUserId: current.userId,
      subjectUserId: current.userId,
      sessionId,
      eventType: "session.revoked",
      outcome: "SUCCESS",
      metadata: { reason },
      createdAt: revokedAt,
    })),
  });

  return updated.count;
}

export function revokeSubjectSessions(
  transaction: Prisma.TransactionClient,
  { userId, schoolId }: { userId: string; schoolId: string | null },
  revokedAt: Date,
  reason: SessionRevocationReason,
): Promise<number> {
  return transaction.$executeRaw`
    UPDATE "sessions"
       SET "revoked_at" = GREATEST("created_at", ${revokedAt}), "revocation_reason" = ${reason}
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "revoked_at" IS NULL
  `;
}
