import type { Prisma } from "../../generated/prisma/client.js";
import type { SchoolStatus } from "../../generated/prisma/enums.js";

export async function lockSchoolStatus(
  transaction: Prisma.TransactionClient,
  schoolId: string,
): Promise<SchoolStatus | null> {
  const [school] = await transaction.$queryRaw<{ status: SchoolStatus | null }[]>`
    SELECT public.lock_silica_school_status(${schoolId}::uuid) AS "status"
  `;

  return school?.status ?? null;
}
