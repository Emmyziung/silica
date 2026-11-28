import type { Prisma } from "../../../generated/prisma/client.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";

export async function persistNewEmailAddress(
  transaction: Prisma.TransactionClient,
  subject: { userId: string; schoolId: string | null },
  email: string,
  verifiedAt: Date,
): Promise<void> {
  try {
    await transaction.user.update({
      where: { id: subject.userId, schoolId: subject.schoolId },
      data: { email, normalizedEmail: email, emailVerifiedAt: verifiedAt },
    });
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new ConflictError({ message: "This email address is unavailable." });
    }
    throw error;
  }
}
