import { randomUUID } from "node:crypto";

import type { Prisma } from "../../../generated/prisma/client.js";
import { AuthenticationFlowPurpose, UserRole } from "../../../generated/prisma/enums.js";
import type { EncryptedPayload } from "../../../shared/crypto/versioned-aead.js";
import type { LockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import { assertAuthenticationCooldown, AUTHENTICATION_COOLDOWN_MS } from "../rate-limits/authentication-cooldown.js";

export interface LockedTotpCredential {
  id: string;
  userId: string;
  schoolId: string;
  encryptedSecret: Uint8Array;
  encryptionNonce: Uint8Array;
  encryptionTag: Uint8Array;
  keyVersion: string;
  lastUsedTimeStep: bigint | null;
  confirmedAt: Date | null;
  enrollmentFlowId: string | null;
  enrollmentExpiresAt: Date | null;
}

export async function storePendingTotpCredential(
  transaction: Prisma.TransactionClient,
  flow: LockedMfaFlow,
  encrypted: EncryptedPayload,
  createdAt: Date,
  enrollmentExpiresAt: Date,
): Promise<void> {
  if (
    flow.purpose !== AuthenticationFlowPurpose.MFA_ENROLLMENT ||
    flow.userRole !== UserRole.SCHOOL_ADMIN ||
    flow.schoolId === null ||
    flow.hasConfirmedTotp
  ) {
    throw new FactorOperationDeniedError();
  }

  const rows = await transaction.$queryRaw<LockedTotpCredential[]>`
    SELECT "id", "user_id" AS "userId", "school_id" AS "schoolId",
      "encrypted_secret" AS "encryptedSecret",
      "encryption_nonce" AS "encryptionNonce",
      "encryption_tag" AS "encryptionTag", "key_version" AS "keyVersion",
      "last_used_time_step" AS "lastUsedTimeStep",
      "confirmed_at" AS "confirmedAt",
      "enrollment_flow_id" AS "enrollmentFlowId",
      "enrollment_expires_at" AS "enrollmentExpiresAt"
    FROM "totp_credentials"
    WHERE "user_id" = ${flow.userId}::uuid
    FOR UPDATE
  `;
  const existing = rows[0];

  if (existing?.confirmedAt) {
    throw new FactorOperationDeniedError();
  }

  if (existing) {
    const recent = await transaction.securityEvent.findFirst({
      where: {
        schoolId: flow.schoolId, subjectUserId: flow.userId, eventType: "totp.enrollment_started",
        createdAt: { gt: new Date(createdAt.getTime() - AUTHENTICATION_COOLDOWN_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    assertAuthenticationCooldown(createdAt, recent?.createdAt);
  }

  const data = {
    schoolId: flow.schoolId,
    encryptedSecret: Uint8Array.from(encrypted.ciphertext),
    encryptionNonce: Uint8Array.from(encrypted.nonce),
    encryptionTag: Uint8Array.from(encrypted.tag),
    keyVersion: encrypted.keyVersion,
    lastUsedTimeStep: null,
    confirmedAt: null,
    enrollmentFlowId: flow.id,
    enrollmentExpiresAt,
  };

  if (existing) {
    await transaction.totpCredential.update({
      where: { id: existing.id },
      data,
    });
  } else {
    await transaction.totpCredential.create({
      data: {
        id: randomUUID(),
        userId: flow.userId,
        ...data,
        createdAt,
      },
    });
  }

  await transaction.securityEvent.create({
    data: {
      schoolId: flow.schoolId,
      actorUserId: flow.userId,
      subjectUserId: flow.userId,
      sessionId: flow.sessionId,
      eventType: "totp.enrollment_started",
      outcome: "SUCCESS",
      createdAt,
    },
  });
}

export async function lockTotpCredential(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
): Promise<LockedTotpCredential | null> {
  const rows = await transaction.$queryRaw<LockedTotpCredential[]>`
    SELECT "id", "user_id" AS "userId", "school_id" AS "schoolId",
      "encrypted_secret" AS "encryptedSecret",
      "encryption_nonce" AS "encryptionNonce",
      "encryption_tag" AS "encryptionTag", "key_version" AS "keyVersion",
      "last_used_time_step" AS "lastUsedTimeStep",
      "confirmed_at" AS "confirmedAt",
      "enrollment_flow_id" AS "enrollmentFlowId",
      "enrollment_expires_at" AS "enrollmentExpiresAt"
    FROM "totp_credentials"
    WHERE "user_id" = ${flow.userId}::uuid
      AND "school_id" = ${flow.schoolId}::uuid
    FOR UPDATE
  `;

  return rows[0] ?? null;
}

export async function acceptTotpTimeStep(
  transaction: Prisma.TransactionClient,
  credential: LockedTotpCredential,
  timeStep: bigint,
  verifiedAt: Date,
  confirmEnrollment: boolean,
): Promise<boolean> {
  if (
    credential.lastUsedTimeStep !== null &&
    timeStep <= credential.lastUsedTimeStep
  ) {
    return false;
  }

  const updated = await transaction.totpCredential.updateMany({
    where: {
      id: credential.id,
      lastUsedTimeStep: credential.lastUsedTimeStep,
      ...(confirmEnrollment
        ? { confirmedAt: null, enrollmentFlowId: credential.enrollmentFlowId }
        : { confirmedAt: { not: null } }),
    },
    data: {
      lastUsedTimeStep: timeStep,
      ...(confirmEnrollment
        ? {
            confirmedAt: verifiedAt,
            enrollmentFlowId: null,
            enrollmentExpiresAt: null,
          }
        : {}),
    },
  });

  return updated.count === 1;
}
