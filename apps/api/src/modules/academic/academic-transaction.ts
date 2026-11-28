import { Prisma } from "../../generated/prisma/client.js";
import { lockSchoolStatus } from "../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction, type TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../shared/errors/http-errors.js";
import { tenantNotFoundError } from "../schools/school.errors.js";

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
