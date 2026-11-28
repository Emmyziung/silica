import { randomUUID } from "node:crypto";

import type { Prisma } from "../../../generated/prisma/client.js";
import type { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import type { LockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import {
  generateProtectedRecoveryCodeSet,
  recoveryCodeKeyRing,
  verifyRecoveryCodeDigest,
} from "./recovery-code.crypto.js";

interface LockedRecoveryCode {
  id: string;
  codeDigest: Uint8Array;
  keyVersion: string;
}

export async function replaceRecoveryCodes(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
  createdAt: Date,
): Promise<readonly string[]> {
  const protectedCodes = generateProtectedRecoveryCodeSet(
    flow.userId,
    flow.schoolId,
  );

  await transaction.recoveryCode.updateMany({
    where: { userId: flow.userId, schoolId: flow.schoolId, usedAt: null },
    data: { usedAt: createdAt },
  });
  await transaction.recoveryCode.createMany({
    data: protectedCodes.map(({ code: _code, digest, keyVersion }) => ({
      id: randomUUID(),
      userId: flow.userId,
      schoolId: flow.schoolId,
      codeDigest: Uint8Array.from(digest),
      keyVersion,
      createdAt,
    })),
  });
  await transaction.securityEvent.create({
    data: {
      schoolId: flow.schoolId,
      actorUserId: flow.userId,
      subjectUserId: flow.userId,
      eventType: "recovery_codes.generated",
      outcome: "SUCCESS",
      metadata: { count: protectedCodes.length },
      createdAt,
    },
  });

  return Object.freeze(protectedCodes.map(({ code }) => code));
}

export async function consumeRecoveryCode(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
  code: string,
  usedAt: Date,
  keyRing: VersionedHmacKeyRing = recoveryCodeKeyRing,
): Promise<boolean> {
  const consumed = await claimRecoveryCode(
    transaction,
    flow,
    code,
    usedAt,
    keyRing,
  );

  if (!consumed) {
    return false;
  }

  await transaction.securityEvent.create({
    data: {
      schoolId: flow.schoolId,
      actorUserId: flow.userId,
      subjectUserId: flow.userId,
      eventType: "recovery_code.used",
      outcome: "SUCCESS",
      createdAt: usedAt,
    },
  });

  return true;
}

export async function claimRecoveryCode(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
  code: string,
  usedAt: Date,
  keyRing: VersionedHmacKeyRing = recoveryCodeKeyRing,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<LockedRecoveryCode[]>`
    SELECT "id", "code_digest" AS "codeDigest", "key_version" AS "keyVersion"
    FROM "recovery_codes"
    WHERE "user_id" = ${flow.userId}::uuid
      AND "school_id" IS NOT DISTINCT FROM ${flow.schoolId}::uuid
      AND "used_at" IS NULL
    ORDER BY "created_at", "id"
    FOR UPDATE
  `;
  const matched = rows.find((candidate) =>
    verifyRecoveryCodeDigest(
      {
        userId: flow.userId,
        schoolId: flow.schoolId,
        code,
        digest: candidate.codeDigest,
        keyVersion: candidate.keyVersion,
      },
      keyRing,
    ),
  );

  if (!matched) {
    return false;
  }

  const updated = await transaction.recoveryCode.updateMany({
    where: { id: matched.id, usedAt: null },
    data: { usedAt },
  });

  if (updated.count !== 1) {
    return false;
  }

  return true;
}
