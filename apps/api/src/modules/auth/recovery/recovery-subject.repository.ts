import type { Prisma } from "../../../generated/prisma/client.js";
import { SchoolStatus, type UserRole } from "../../../generated/prisma/enums.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";

export interface RecoverySubject {
  id: string;
  sessionId: null;
  expiresAt: Date;
  userId: string;
  schoolId: string | null;
  role: UserRole;
  email: string;
}

export async function lockRecoverySubject(
  transaction: Prisma.TransactionClient,
  input: { flowId: string; schoolId: string | null; administrator: boolean },
): Promise<RecoverySubject | null> {
  if (input.schoolId !== null && await lockSchoolStatus(transaction, input.schoolId) !== SchoolStatus.ACTIVE) {
    return null;
  }
  const [subject] = await transaction.$queryRaw<Omit<RecoverySubject, "sessionId">[]>`
    SELECT flow."id", flow."expires_at" AS "expiresAt", actor."id" AS "userId",
           actor."school_id" AS "schoolId", actor."role", actor."normalized_email" AS "email"
      FROM "users" AS actor
      JOIN "authentication_flows" AS flow ON flow."user_id" = actor."id"
     WHERE flow."id" = ${input.flowId}::uuid
       AND flow."purpose" = 'ACCOUNT_RECOVERY'
       AND flow."school_id" IS NOT DISTINCT FROM ${input.schoolId}::uuid
       AND actor."school_id" IS NOT DISTINCT FROM ${input.schoolId}::uuid
       AND actor."status" = 'ACTIVE'
       AND actor."password_hash" IS NOT NULL
       AND actor."email_verified_at" IS NOT NULL
       AND CASE WHEN ${input.administrator} THEN
             CASE WHEN ${input.schoolId}::uuid IS NULL
                  THEN actor."role" = 'PLATFORM_ADMIN'
                  ELSE actor."role" = 'SCHOOL_ADMIN' END
           ELSE ${input.schoolId}::uuid IS NOT NULL AND actor."role" IN ('TEACHER', 'STUDENT', 'GUARDIAN') END
     FOR UPDATE OF actor
  `;

  return subject ? { ...subject, sessionId: null } : null;
}
