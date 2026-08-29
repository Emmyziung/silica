import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const OPAQUE_TOKEN_BYTES = 32;
const OPAQUE_TOKEN_LENGTH = 43;
const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export class InvalidOpaqueTokenError extends Error {
  constructor() {
    super("The opaque token is malformed.");
    this.name = "InvalidOpaqueTokenError";
  }
}

export function generateOpaqueToken(
  generateBytes: (size: number) => Buffer = randomBytes,
): string {
  const bytes = generateBytes(OPAQUE_TOKEN_BYTES);

  if (bytes.length !== OPAQUE_TOKEN_BYTES) {
    throw new Error("The secure random generator returned an invalid length.");
  }

  return bytes.toString("base64url");
}

export function parseOpaqueToken(candidate: unknown): string {
  if (
    typeof candidate !== "string" ||
    candidate.length !== OPAQUE_TOKEN_LENGTH ||
    !OPAQUE_TOKEN_PATTERN.test(candidate)
  ) {
    throw new InvalidOpaqueTokenError();
  }

  const decoded = Buffer.from(candidate, "base64url");

  if (
    decoded.length !== OPAQUE_TOKEN_BYTES ||
    decoded.toString("base64url") !== candidate
  ) {
    throw new InvalidOpaqueTokenError();
  }

  return candidate;
}

export function digestOpaqueToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function secureDigestMatches(
  storedDigest: Uint8Array,
  candidateDigest: Uint8Array,
): boolean {
  const stored = Buffer.from(storedDigest);
  const candidate = Buffer.from(candidateDigest);

  return (
    stored.length === candidate.length && timingSafeEqual(stored, candidate)
  );
}
