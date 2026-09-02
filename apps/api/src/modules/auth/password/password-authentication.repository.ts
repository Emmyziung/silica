import type { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";

export interface UpgradePasswordHashInput {
  userId: string;
  schoolId: string | null;
  expectedHash: string;
  replacementHash: string;
}

export interface PasswordAuthenticationRepository {
  upgradeHashIfCurrent(
    input: UpgradePasswordHashInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<boolean>;
}

export async function upgradePasswordHashIfCurrent(
  transaction: Prisma.TransactionClient,
  input: UpgradePasswordHashInput,
): Promise<boolean> {
  const result = await transaction.user.updateMany({
    where: {
      id: input.userId,
      schoolId: input.schoolId,
      passwordHash: input.expectedHash,
    },
    data: { passwordHash: input.replacementHash },
  });

  return result.count === 1;
}

export class PrismaPasswordAuthenticationRepository
  implements PasswordAuthenticationRepository
{
  async upgradeHashIfCurrent(
    input: UpgradePasswordHashInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<boolean> {
    if (transaction) {
      return upgradePasswordHashIfCurrent(transaction, input);
    }

    return input.schoolId === null
      ? managementDatabase.$transaction((activeTransaction) =>
          upgradePasswordHashIfCurrent(activeTransaction, input),
        )
      : withTenantTransaction(input.schoolId, (activeTransaction) =>
          upgradePasswordHashIfCurrent(activeTransaction, input),
        );
  }
}

export const passwordAuthenticationRepository =
  new PrismaPasswordAuthenticationRepository();
