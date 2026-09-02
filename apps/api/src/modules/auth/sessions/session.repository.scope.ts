import type { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";

type TransactionOperation<T> = (
  transaction: Prisma.TransactionClient,
) => Promise<T>;

export function runSessionTransaction<T>(
  schoolId: string | null,
  operation: TransactionOperation<T>,
  transaction?: Prisma.TransactionClient,
): Promise<T> {
  if (transaction) {
    return operation(transaction);
  }

  return schoolId === null
    ? managementDatabase.$transaction(operation)
    : withTenantTransaction(schoolId, operation);
}
