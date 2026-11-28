import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { InvalidAuthenticationChallengeError } from "../auth/challenges/authentication-challenge.service.js";
import { InvalidSchoolEmailVerificationError } from "./registration.errors.js";

export interface CreatePendingRegistrationInput {
  schoolId: string;
  schoolName: string;
  schoolSlug: string;
  timezone: string;
  administratorId: string;
  administratorEmail: string;
  passwordHash: string;
  createdAt: Date;
}

export interface SchoolEmailVerificationContext {
  schoolId: string;
  administratorId: string;
  administratorEmail: string;
}

export interface SchoolRegistrationRepository {
  createPending(
    input: CreatePendingRegistrationInput,
    createVerification: (
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<void>;
  verifyEmail(
    input: { flowId: string; challengeId: string; verifiedAt: Date },
    consumeVerification: (
      context: SchoolEmailVerificationContext,
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<SchoolEmailVerificationContext>;
}

export type RegistrationTransactionRunner = <T>(
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

const runManagementTransaction: RegistrationTransactionRunner = (operation) =>
  managementDatabase.$transaction(operation);

interface PendingVerificationRow {
  schoolId: string;
  schoolStatus: SchoolStatus;
  initialAdministratorId: string | null;
  administratorId: string;
  administratorEmail: string;
  administratorStatus: UserStatus;
  emailVerifiedAt: Date | null;
  flowPurpose: AuthenticationFlowPurpose;
  challengePurpose: AuthenticationChallengePurpose;
}

export class PrismaSchoolRegistrationRepository
  implements SchoolRegistrationRepository
{
  constructor(
    private readonly runTransaction: RegistrationTransactionRunner =
      runManagementTransaction,
  ) {}

  async createPending(
    input: CreatePendingRegistrationInput,
    createVerification: (
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<void> {
    await this.runTransaction(async (transaction) => {
      await transaction.school.create({
        data: {
          id: input.schoolId,
          name: input.schoolName,
          slug: input.schoolSlug,
          timezone: input.timezone,
          status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });
      await transaction.user.create({
        data: {
          id: input.administratorId,
          schoolId: input.schoolId,
          role: UserRole.SCHOOL_ADMIN,
          status: UserStatus.PENDING_VERIFICATION,
          email: input.administratorEmail,
          normalizedEmail: input.administratorEmail,
          passwordHash: input.passwordHash,
          passwordChangedAt: input.createdAt,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });
      await transaction.school.update({
        where: { id: input.schoolId },
        data: {
          initialAdministratorId: input.administratorId,
          updatedAt: input.createdAt,
        },
      });

      await createVerification(transaction);

      await transaction.securityEvent.create({
        data: {
          schoolId: input.schoolId,
          subjectUserId: input.administratorId,
          eventType: "school.registration_created",
          outcome: "SUCCESS",
          metadata: { schoolSlug: input.schoolSlug },
          createdAt: input.createdAt,
        },
      });
    });
  }

  async verifyEmail(
    input: { flowId: string; challengeId: string; verifiedAt: Date },
    consumeVerification: (
      context: SchoolEmailVerificationContext,
      transaction: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<SchoolEmailVerificationContext> {
    const result = await this.runTransaction(async (transaction) => {
      const rows = await transaction.$queryRaw<PendingVerificationRow[]>`
        SELECT
          school."id" AS "schoolId",
          school."status" AS "schoolStatus",
          school."initial_administrator_id" AS "initialAdministratorId",
          administrator."id" AS "administratorId",
          administrator."normalized_email" AS "administratorEmail",
          administrator."status" AS "administratorStatus",
          administrator."email_verified_at" AS "emailVerifiedAt",
          flow."purpose" AS "flowPurpose",
          challenge."purpose" AS "challengePurpose"
        FROM "authentication_flows" AS flow
        JOIN "authentication_challenges" AS challenge
          ON challenge."flow_id" = flow."id"
        JOIN "users" AS administrator
          ON administrator."id" = flow."user_id"
        JOIN "schools" AS school
          ON school."id" = flow."school_id"
        WHERE flow."id" = ${input.flowId}::uuid
          AND challenge."id" = ${input.challengeId}::uuid
        FOR UPDATE OF school, administrator, flow, challenge
      `;
      const row = rows[0];

      if (
        !row ||
        row.schoolStatus !== SchoolStatus.PENDING_EMAIL_VERIFICATION ||
        row.initialAdministratorId !== row.administratorId ||
        row.administratorStatus !== UserStatus.PENDING_VERIFICATION ||
        row.emailVerifiedAt !== null ||
        row.flowPurpose !== AuthenticationFlowPurpose.SCHOOL_REGISTRATION ||
        row.challengePurpose !==
          AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION
      ) {
        throw new InvalidSchoolEmailVerificationError();
      }

      const context = {
        schoolId: row.schoolId,
        administratorId: row.administratorId,
        administratorEmail: row.administratorEmail,
      };

      try {
        await consumeVerification(context, transaction);
      } catch (error: unknown) {
        if (error instanceof InvalidAuthenticationChallengeError) {
          // Commit any failed-attempt counter before returning the denial.
          return null;
        }
        throw error;
      }

      const userUpdate = await transaction.user.updateMany({
        where: {
          id: row.administratorId,
          schoolId: row.schoolId,
          status: UserStatus.PENDING_VERIFICATION,
          emailVerifiedAt: null,
        },
        data: {
          emailVerifiedAt: input.verifiedAt,
          updatedAt: input.verifiedAt,
        },
      });
      const schoolUpdate = await transaction.school.updateMany({
        where: {
          id: row.schoolId,
          initialAdministratorId: row.administratorId,
          status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
        },
        data: {
          status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
          updatedAt: input.verifiedAt,
        },
      });

      if (userUpdate.count !== 1 || schoolUpdate.count !== 1) {
        throw new InvalidSchoolEmailVerificationError();
      }

      await transaction.securityEvent.create({
        data: {
          schoolId: row.schoolId,
          subjectUserId: row.administratorId,
          eventType: "school.registration_email_verified",
          outcome: "SUCCESS",
          createdAt: input.verifiedAt,
        },
      });

      return Object.freeze(context);
    });

    if (!result) {
      throw new InvalidSchoolEmailVerificationError();
    }
    return result;
  }
}

export const schoolRegistrationRepository =
  new PrismaSchoolRegistrationRepository();
