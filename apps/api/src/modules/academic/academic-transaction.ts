import { Prisma } from "../../generated/prisma/client.js";
import { lockSchoolStatus } from "../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction, type TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/http-errors.js";
import type { AcademicAuditActor } from "./academic-audit.js";
import { tenantNotFoundError } from "../schools/school.errors.js";

export function requireAcademicRecord<T>(record: T | null): T {
  if (!record) throw new NotFoundError();
  return record;
}

export async function lockAcademicAccount(db: TenantTransaction, schoolId: string, id: string) {
  await db.$queryRaw`
    SELECT id FROM public.users
     WHERE school_id = ${schoolId}::uuid AND id = ${id}::uuid FOR SHARE
  `;
  return db.user.findFirst({ where: { schoolId, id }, select: { role: true, status: true } });
}

export async function requireActiveAcademicAdmin(db: TenantTransaction, actor: AcademicAuditActor) {
  const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
  if (account?.role !== "SCHOOL_ADMIN" || account.status !== "ACTIVE") throw new ForbiddenError();
}

export async function writeAcademicRecord<T>(
  schoolId: string,
  operation: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  try {
    return await withTenantTransaction(schoolId, async (transaction) => {
      if (await lockSchoolStatus(transaction, schoolId) !== "ACTIVE") {
        throw tenantNotFoundError();
      }
      return operation(transaction);
    });
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError({ message: "An academic record already exists with conflicting details." });
    }
    throw error;
  }
}
