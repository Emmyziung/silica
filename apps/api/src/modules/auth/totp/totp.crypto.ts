import { timingSafeEqual } from "node:crypto";

import { Secret, TOTP } from "otpauth";

import { env } from "../../../config/env.js";
import {
  type EncryptedPayload,
  VersionedAeadKeyRing,
} from "../../../shared/crypto/versioned-aead.js";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_WINDOW = 1;
const TOTP_SECRET_BYTES = 20;
const TOTP_PATTERN = /^\d{6}$/u;

export const totpKeyRing = new VersionedAeadKeyRing(
  env.MFA_TOTP_ENCRYPTION_KEYS ?? env.EMAIL_OUTBOX_ENCRYPTION_KEYS,
);

function totpAssociatedData(userId: string, schoolId: string): Buffer {
  return Buffer.from(
    JSON.stringify(["silica-totp-secret-v1", userId, schoolId]),
    "utf8",
  );
}

export function createTotpEnrollment(input: {
  userId: string;
  schoolId: string;
  email: string;
  issuer: string;
  keyRing?: VersionedAeadKeyRing;
}): {
  encrypted: EncryptedPayload;
  secret: string;
  uri: string;
} {
  const secret = new Secret({ size: TOTP_SECRET_BYTES });
  const totp = new TOTP({
    issuer: input.issuer,
    label: input.email,
    algorithm: "SHA1",
    digits: TOTP_DIGITS,
    period: TOTP_PERIOD_SECONDS,
    secret,
  });
  const plaintext = Buffer.from(secret.bytes);

  try {
    return {
      encrypted: (input.keyRing ?? totpKeyRing).encrypt(
        plaintext,
        totpAssociatedData(input.userId, input.schoolId),
      ),
      secret: secret.base32,
      uri: totp.toString(),
    };
  } finally {
    plaintext.fill(0);
  }
}

export function decryptTotpSecret(input: {
  userId: string;
  schoolId: string;
  encrypted: EncryptedPayload;
  keyRing?: VersionedAeadKeyRing;
}): Buffer {
  return (input.keyRing ?? totpKeyRing).decrypt(
    input.encrypted,
    totpAssociatedData(input.userId, input.schoolId),
  );
}

export function parseTotpCode(candidate: unknown): string {
  if (typeof candidate !== "string" || !TOTP_PATTERN.test(candidate)) {
    throw new Error("The TOTP code is malformed.");
  }

  return candidate;
}

export function matchTotpTimeStep(
  secretBytes: Uint8Array,
  code: string,
  timestamp: Date,
): bigint | null {
  const parsed = parseTotpCode(code);
  const secret = new Secret({ buffer: Uint8Array.from(secretBytes).buffer });
  const currentStep = TOTP.counter({
    period: TOTP_PERIOD_SECONDS,
    timestamp: timestamp.getTime(),
  });
  let matched: bigint | null = null;

  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) {
      continue;
    }

    const expected = TOTP.generate({
      secret,
      algorithm: "SHA1",
      digits: TOTP_DIGITS,
      period: TOTP_PERIOD_SECONDS,
      timestamp: step * TOTP_PERIOD_SECONDS * 1_000,
    });
    const matches = timingSafeEqual(
      Buffer.from(parsed, "ascii"),
      Buffer.from(expected, "ascii"),
    );

    if (matches) {
      matched = BigInt(step);
    }
  }

  return matched;
}
