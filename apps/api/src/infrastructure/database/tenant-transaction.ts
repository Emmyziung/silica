import type { Prisma } from "../../generated/prisma/client.js";
import { database } from "./client.js";

export type TenantTransaction = Prisma.TransactionClient;

/**
 * Runs tenant-owned database work with PostgreSQL RLS context scoped to exactly
 * one transaction. Tenant IDs must come from trusted server-side resolution.
 */
export async function withTenantTransaction<T>(
  tenantId: string,
  operation: (transaction: TenantTransaction) => Promise<T>,
  isolationLevel?: Prisma.TransactionIsolationLevel,
): Promise<T> {
  return database.$transaction(async (transaction) => {
    await transaction.$queryRaw`
      SELECT set_config('app.current_tenant_id', ${tenantId}, true)
    `;

    return operation(transaction);
  }, isolationLevel ? { isolationLevel } : undefined);
}
