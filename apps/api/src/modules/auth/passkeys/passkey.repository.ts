import { randomUUID } from "node:crypto";

import type { Prisma } from "../../../generated/prisma/client.js";
import type { CredentialDeviceType } from "@simplewebauthn/server";
import type { LockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { MAXIMUM_PASSKEYS_PER_USER } from "../mfa/mfa.constants.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";

export interface StoredPasskey {
  id: string;
  credentialId: Uint8Array;
  publicKey: Uint8Array;
  counter: bigint;
  transports: string[];
}

export async function listPasskeys(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
): Promise<StoredPasskey[]> {
  return transaction.passkeyCredential.findMany({
    where: { userId: flow.userId, schoolId: flow.schoolId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      credentialId: true,
      publicKey: true,
      counter: true,
      transports: true,
    },
  });
}

export async function storePasskey(
  transaction: Prisma.TransactionClient,
  input: {
    flow: LockedMfaFlow;
    name: string;
    credentialId: Uint8Array;
    publicKey: Uint8Array;
    counter: number;
    transports: string[];
    deviceType: CredentialDeviceType;
    backedUp: boolean;
    aaguid: string;
    createdAt: Date;
  },
): Promise<number> {
  if (input.flow.passkeyCount >= MAXIMUM_PASSKEYS_PER_USER) {
    throw new FactorOperationDeniedError();
  }

  await transaction.passkeyCredential.create({
    data: {
      id: randomUUID(),
      userId: input.flow.userId,
      schoolId: input.flow.schoolId,
      name: input.name,
      credentialId: Uint8Array.from(input.credentialId),
      publicKey: Uint8Array.from(input.publicKey),
      counter: BigInt(input.counter),
      transports: input.transports,
      deviceType: input.deviceType,
      backedUp: input.backedUp,
      aaguid: input.aaguid,
      createdAt: input.createdAt,
    },
  });
  await transaction.securityEvent.create({
    data: {
      schoolId: input.flow.schoolId,
      actorUserId: input.flow.userId,
      subjectUserId: input.flow.userId,
      sessionId: input.flow.sessionId,
      eventType: "passkey.registered",
      outcome: "SUCCESS",
      metadata: {
        deviceType: input.deviceType,
        backedUp: input.backedUp,
      },
      createdAt: input.createdAt,
    },
  });

  return input.flow.passkeyCount + 1;
}

export async function lockPasskeyByCredentialId(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "userId" | "schoolId">,
  credentialId: Uint8Array,
): Promise<StoredPasskey | null> {
  const rows = await transaction.$queryRaw<StoredPasskey[]>`
    SELECT "id", "credential_id" AS "credentialId",
           "public_key" AS "publicKey", "counter", "transports"
    FROM "passkey_credentials"
    WHERE "credential_id" = ${credentialId}
      AND "user_id" = ${flow.userId}::uuid
      AND "school_id" IS NOT DISTINCT FROM ${flow.schoolId}::uuid
    FOR UPDATE
  `;

  return rows[0] ?? null;
}

export async function recordPasskeyUse(
  transaction: Prisma.TransactionClient,
  credential: StoredPasskey,
  input: {
    newCounter: number;
    deviceType: CredentialDeviceType;
    backedUp: boolean;
    usedAt: Date;
  },
): Promise<boolean> {
  const updated = await transaction.passkeyCredential.updateMany({
    where: { id: credential.id, counter: credential.counter },
    data: {
      counter: BigInt(input.newCounter),
      deviceType: input.deviceType,
      backedUp: input.backedUp,
      lastUsedAt: input.usedAt,
    },
  });

  return updated.count === 1;
}
