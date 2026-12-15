import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { SchoolApprovalDeniedError } from "./school-approval.errors.js";
import { queueSchoolApproval } from "./school-application-email.js";

const RECENT_AUTHENTICATION_MILLISECONDS = 10 * 60 * 1_000;
const MAXIMUM_CLOCK_LEEWAY_MILLISECONDS = 30 * 1_000;

export interface ApproveSchoolInput {
  actorUserId: string;
  sessionId: string;
  schoolId: string;
  approvedAt: Date;
}

export interface SchoolApprovalRepository {
  approve(input: ApproveSchoolInput): Promise<{ schoolId: string }>;
}

export type SchoolApprovalTransactionRunner = <T>(
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

const runManagementTransaction: SchoolApprovalTransactionRunner = (operation) =>
  managementDatabase.$transaction(operation);

interface LockedApprovalRow {
  actorRole: UserRole;
  actorStatus: UserStatus;
  actorSchoolId: string | null;
  sessionRole: UserRole;
  sessionSchoolId: string | null;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  passwordAuthenticatedAt: Date;
  mfaAuthenticatedAt: Date | null;
  mfaMethod: AuthenticationMfaMethod | null;
  revokedAt: Date | null;
  passkeyCount: number;
  schoolStatus: SchoolStatus;
  schoolName: string;
  schoolSlug: string;
  initialAdministratorId: string | null;
  administratorRole: UserRole | null;
  administratorStatus: UserStatus | null;
  administratorEmailVerifiedAt: Date | null;
  administratorEmail: string;
}

function isRecentAuthentication(
  authenticatedAt: Date | null,
  approvedAt: Date,
): boolean {
  if (!authenticatedAt) {
    return false;
  }

  const age = approvedAt.getTime() - authenticatedAt.getTime();

  return (
    age >= -MAXIMUM_CLOCK_LEEWAY_MILLISECONDS &&
    age <= RECENT_AUTHENTICATION_MILLISECONDS
  );
}

async function approveSchool(
  transaction: Prisma.TransactionClient,
  input: ApproveSchoolInput,
): Promise<{ schoolId: string }> {
  const rows = await transaction.$queryRaw<LockedApprovalRow[]>`
    SELECT
      actor."role" AS "actorRole",
      actor."status" AS "actorStatus",
      actor."school_id" AS "actorSchoolId",
      session."role_snapshot" AS "sessionRole",
      session."school_id" AS "sessionSchoolId",
      session."last_activity_at" AS "lastActivityAt",
      session."idle_expires_at" AS "idleExpiresAt",
      session."absolute_expires_at" AS "absoluteExpiresAt",
      session."password_authenticated_at" AS "passwordAuthenticatedAt",
      session."mfa_authenticated_at" AS "mfaAuthenticatedAt",
      session."mfa_method" AS "mfaMethod",
      session."revoked_at" AS "revokedAt",
      (
        SELECT COUNT(*)::integer
          FROM "passkey_credentials" AS passkey
         WHERE passkey."user_id" = actor."id"
           AND passkey."school_id" IS NULL
      ) AS "passkeyCount",
      school."status" AS "schoolStatus",
      school."name" AS "schoolName",
      school."slug" AS "schoolSlug",
      school."initial_administrator_id" AS "initialAdministratorId",
      administrator."role" AS "administratorRole",
      administrator."status" AS "administratorStatus",
      administrator."email" AS "administratorEmail",
      administrator."email_verified_at" AS "administratorEmailVerifiedAt"
    FROM "users" AS actor
    JOIN "sessions" AS session
      ON session."user_id" = actor."id"
    JOIN "schools" AS school
      ON school."id" = ${input.schoolId}::uuid
    JOIN "users" AS administrator
      ON administrator."id" = school."initial_administrator_id"
    WHERE actor."id" = ${input.actorUserId}::uuid
      AND session."id" = ${input.sessionId}::uuid
    FOR UPDATE OF actor, session, school, administrator
  `;
  const row = rows[0];

  if (
    !row ||
    row.actorRole !== UserRole.PLATFORM_ADMIN ||
    row.actorStatus !== UserStatus.ACTIVE ||
    row.actorSchoolId !== null ||
    row.sessionRole !== UserRole.PLATFORM_ADMIN ||
    row.sessionSchoolId !== null ||
    row.revokedAt !== null ||
    row.lastActivityAt > input.approvedAt ||
    row.idleExpiresAt <= input.approvedAt ||
    row.absoluteExpiresAt <= input.approvedAt ||
    !isRecentAuthentication(row.passwordAuthenticatedAt, input.approvedAt) ||
    !isRecentAuthentication(row.mfaAuthenticatedAt, input.approvedAt) ||
    row.mfaMethod !== AuthenticationMfaMethod.PASSKEY ||
    (row.mfaAuthenticatedAt?.getTime() ?? 0) <
      row.passwordAuthenticatedAt.getTime() ||
    row.passkeyCount < 2 ||
    row.schoolStatus !== SchoolStatus.PENDING_PLATFORM_APPROVAL ||
    row.initialAdministratorId === null ||
    row.administratorRole !== UserRole.SCHOOL_ADMIN ||
    row.administratorStatus !== UserStatus.PENDING_VERIFICATION ||
    row.administratorEmailVerifiedAt === null
  ) {
    throw new SchoolApprovalDeniedError();
  }

  const updated = await transaction.school.updateMany({
    where: {
      id: input.schoolId,
      status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
      initialAdministratorId: row.initialAdministratorId,
    },
    data: {
      status: SchoolStatus.ACTIVE,
      updatedAt: input.approvedAt,
    },
  });

  if (updated.count !== 1) {
    throw new SchoolApprovalDeniedError();
  }

  await transaction.securityEvent.create({
    data: {
      schoolId: input.schoolId,
      actorUserId: input.actorUserId,
      subjectUserId: row.initialAdministratorId,
      sessionId: input.sessionId,
      eventType: "school.approved",
      outcome: "SUCCESS",
      metadata: { authenticationMethod: "PASSKEY" },
      createdAt: input.approvedAt,
    },
  });

  await queueSchoolApproval(transaction, { schoolId: input.schoolId, name: row.schoolName, slug: row.schoolSlug,
    administratorId: row.initialAdministratorId, email: row.administratorEmail });

  return Object.freeze({ schoolId: input.schoolId });
}

export class PrismaSchoolApprovalRepository
  implements SchoolApprovalRepository
{
  constructor(
    private readonly runTransaction: SchoolApprovalTransactionRunner =
      runManagementTransaction,
  ) {}

  async approve(input: ApproveSchoolInput): Promise<{ schoolId: string }> {
    return this.runTransaction((transaction) =>
      approveSchool(transaction, input),
    );
  }
}

export const schoolApprovalRepository = new PrismaSchoolApprovalRepository();
