import { randomBytes } from "node:crypto";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

import { env } from "../../../config/env.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { secureDigestMatches } from "../../../shared/crypto/opaque-token.js";
import { RECOVERY_CODES_PER_SET } from "../mfa/mfa.constants.js";
import { recoveryCodeSchema } from "./recovery-code.schema.js";

export interface ProtectedRecoveryCode {
  code: string;
  digest: Buffer;
  keyVersion: string;
}

export const recoveryCodeKeyRing = new VersionedHmacKeyRing(
  env.MFA_RECOVERY_CODE_HMAC_KEYS ?? env.AUTH_CODE_HMAC_KEYS,
);

function recoveryCodeMessage(
  userId: string,
  schoolId: string | null,
  code: string,
): Buffer {
  return Buffer.from(
    JSON.stringify(["silica-recovery-code-v1", userId, schoolId, code]),
    "utf8",
  );
}

export function generateRecoveryCode(
  generateBytes: (size: number) => Buffer = randomBytes,
): string {
  const entropy = generateBytes(20);
  if (entropy.length !== 20) {
    throw new Error("Recovery-code entropy generation failed.");
  }

  return entropyToMnemonic(Uint8Array.from(entropy), wordlist);
}

export function parseRecoveryCode(candidate: unknown): string {
  const result = recoveryCodeSchema.safeParse(candidate);
  if (!result.success) {
    throw new Error("The recovery code is malformed.");
  }

  return result.data;
}

export function protectRecoveryCode(
  userId: string,
  schoolId: string | null,
  code: string,
  keyRing: VersionedHmacKeyRing = recoveryCodeKeyRing,
): ProtectedRecoveryCode {
  const { digest, version } = keyRing.digestWithActiveKey(
    recoveryCodeMessage(userId, schoolId, code),
  );

  return { code, digest, keyVersion: version };
}

export function verifyRecoveryCodeDigest(
  input: {
    userId: string;
    schoolId: string | null;
    code: string;
    digest: Uint8Array;
    keyVersion: string;
  },
  keyRing: VersionedHmacKeyRing = recoveryCodeKeyRing,
): boolean {
  const candidate = keyRing.digest(
    input.keyVersion,
    recoveryCodeMessage(input.userId, input.schoolId, input.code),
  );

  return candidate !== null && secureDigestMatches(input.digest, candidate);
}

export function generateProtectedRecoveryCodeSet(
  userId: string,
  schoolId: string | null,
  keyRing: VersionedHmacKeyRing = recoveryCodeKeyRing,
  generateCode: () => string = generateRecoveryCode,
): readonly ProtectedRecoveryCode[] {
  const codes = new Set<string>();

  while (codes.size < RECOVERY_CODES_PER_SET) {
    codes.add(generateCode());
  }

  return Object.freeze(
    [...codes].map((code) => protectRecoveryCode(userId, schoolId, code, keyRing)),
  );
}
