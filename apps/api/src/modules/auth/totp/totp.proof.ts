import type { Prisma } from "../../../generated/prisma/client.js";
import { decryptTotpSecret, matchTotpTimeStep } from "./totp.crypto.js";
import { acceptTotpTimeStep, type LockedTotpCredential } from "./totp.repository.js";

export async function verifyLockedTotp(
  transaction: Prisma.TransactionClient,
  credential: LockedTotpCredential,
  code: string,
  verifiedAt: Date,
  enrollment = false,
): Promise<boolean> {
  if (!enrollment && credential.confirmedAt === null) return false;

  const plaintext = decryptTotpSecret({
    userId: credential.userId,
    schoolId: credential.schoolId,
    encrypted: {
      ciphertext: Buffer.from(credential.encryptedSecret),
      nonce: Buffer.from(credential.encryptionNonce),
      tag: Buffer.from(credential.encryptionTag),
      keyVersion: credential.keyVersion,
    },
  });
  try {
    const timeStep = matchTotpTimeStep(plaintext, code, verifiedAt);
    return timeStep !== null && await acceptTotpTimeStep(
      transaction, credential, timeStep, verifiedAt, enrollment,
    );
  } finally {
    plaintext.fill(0);
  }
}
