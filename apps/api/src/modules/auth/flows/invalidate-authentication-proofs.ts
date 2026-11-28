import type { Prisma } from "../../../generated/prisma/client.js";

export async function invalidateAuthenticationProofs(
  transaction: Prisma.TransactionClient,
  { userId, schoolId }: { userId: string; schoolId: string | null },
  at: Date,
): Promise<void> {
  await transaction.$executeRaw`
    UPDATE "authentication_challenges"
       SET "consumed_at" = GREATEST("created_at", ${at})
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "consumed_at" IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "consumed_at" = GREATEST("created_at", ${at})
     WHERE "user_id" = ${userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${schoolId}::uuid
       AND "consumed_at" IS NULL
  `;
}
