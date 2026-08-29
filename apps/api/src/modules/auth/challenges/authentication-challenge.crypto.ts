import { createHash, randomInt } from "node:crypto";

import type { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import type { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { EMAIL_OWNERSHIP_CODE_DIGITS } from "./authentication-challenge.constants.js";

const EMAIL_CODE_LIMIT = 10 ** EMAIL_OWNERSHIP_CODE_DIGITS;
const EMAIL_CODE_PATTERN = /^\d{8}$/u;

export interface AuthenticationChallengeDigestBinding {
  challengeId: string;
  flowId: string;
  userId: string;
  schoolId: string | null;
  purpose: AuthenticationChallengePurpose;
  targetDigest: Uint8Array;
}

function encodeChallengeSecretMessage(
  binding: AuthenticationChallengeDigestBinding,
  secret: string,
): Buffer {
  return Buffer.from(
    JSON.stringify([
      "silica-authentication-challenge-v1",
      binding.challengeId,
      binding.flowId,
      binding.userId,
      binding.schoolId,
      binding.purpose,
      Buffer.from(binding.targetDigest).toString("base64url"),
      secret,
    ]),
    "utf8",
  );
}

export function digestAuthenticationChallengeTarget(target: string): Buffer {
  return createHash("sha256")
    .update("silica-authentication-challenge-target-v1\0", "utf8")
    .update(target, "utf8")
    .digest();
}

export function digestTokenChallenge(
  binding: AuthenticationChallengeDigestBinding,
  token: string,
): Buffer {
  return createHash("sha256")
    .update(encodeChallengeSecretMessage(binding, token))
    .digest();
}

export function digestEmailOwnershipCode(
  binding: AuthenticationChallengeDigestBinding,
  code: string,
  keyRing: VersionedHmacKeyRing,
  keyVersion?: string,
): { digest: Buffer; keyVersion: string } | null {
  const message = encodeChallengeSecretMessage(binding, code);

  if (keyVersion) {
    const digest = keyRing.digest(keyVersion, message);

    return digest ? { digest, keyVersion } : null;
  }

  const { digest, version } = keyRing.digestWithActiveKey(message);

  return { digest, keyVersion: version };
}

export function generateEmailOwnershipCode(
  generateInteger: (maximum: number) => number = randomInt,
): string {
  return generateInteger(EMAIL_CODE_LIMIT)
    .toString(10)
    .padStart(EMAIL_OWNERSHIP_CODE_DIGITS, "0");
}

export function parseEmailOwnershipCode(candidate: unknown): string {
  if (typeof candidate !== "string" || !EMAIL_CODE_PATTERN.test(candidate)) {
    throw new Error("The email ownership code is malformed.");
  }

  return candidate;
}
