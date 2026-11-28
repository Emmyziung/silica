import { env } from "../../../config/env.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";

export const rateLimitKeyRing = new VersionedHmacKeyRing(env.RATE_LIMIT_HMAC_KEYS ?? env.AUTH_CODE_HMAC_KEYS);

export function digestRequestIdentity(
  keyRing: VersionedHmacKeyRing,
  purpose: string,
  schoolId: string | null,
  identity: string,
): Buffer {
  const message = Buffer.from(JSON.stringify(["silica-auth-rate-limit-v1", purpose, schoolId, identity]));
  return keyRing.digestWithActiveKey(message).digest;
}
