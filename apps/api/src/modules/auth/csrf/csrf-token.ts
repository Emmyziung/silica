import { randomBytes, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { env } from "../../../config/env.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import {
  CSRF_CLOCK_LEEWAY_MILLISECONDS,
  CSRF_TOKEN_LIFETIME_MILLISECONDS,
} from "./csrf.constants.js";

const CSRF_NONCE_BYTES = 32;
const CSRF_NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const CSRF_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

const csrfPayloadSchema = z
  .object({
    issuedAt: z.number().int().nonnegative(),
    nonce: z.string().regex(CSRF_NONCE_PATTERN),
    version: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,15}$/u),
  })
  .strict();

export interface CsrfTokenBinding {
  audience: string;
  sessionId: string | null;
}

interface CsrfTokenServiceDependencies {
  generateNonce: () => string;
  keyRing: VersionedHmacKeyRing;
  now: () => Date;
}

function encodeSignedMessage(
  encodedPayload: string,
  binding: CsrfTokenBinding,
): Buffer {
  return Buffer.from(
    JSON.stringify([
      "silica-signed-double-submit-csrf-v1",
      binding.audience,
      binding.sessionId,
      encodedPayload,
    ]),
    "utf8",
  );
}

function securelyEqual(first: string, second: string): boolean {
  const firstBytes = Buffer.from(first, "utf8");
  const secondBytes = Buffer.from(second, "utf8");

  return (
    firstBytes.length === secondBytes.length &&
    timingSafeEqual(firstBytes, secondBytes)
  );
}

const defaultDependencies: CsrfTokenServiceDependencies = {
  generateNonce: () => randomBytes(CSRF_NONCE_BYTES).toString("base64url"),
  keyRing: new VersionedHmacKeyRing(
    env.CSRF_HMAC_KEYS ?? env.AUTH_CODE_HMAC_KEYS,
  ),
  now: () => new Date(),
};

export class CsrfTokenService {
  constructor(
    private readonly dependencies: CsrfTokenServiceDependencies =
      defaultDependencies,
  ) {}

  issue(binding: CsrfTokenBinding): string {
    const payload = csrfPayloadSchema.parse({
      issuedAt: this.dependencies.now().getTime(),
      nonce: this.dependencies.generateNonce(),
      version: this.dependencies.keyRing.activeVersion,
    });
    const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
    );
    const signature = this.dependencies.keyRing.digest(
      payload.version,
      encodeSignedMessage(encodedPayload, binding),
    );

    if (!signature) {
      throw new Error("The active CSRF signing key is unavailable.");
    }

    return `${encodedPayload}.${signature.toString("base64url")}`;
  }

  verify(
    cookieToken: unknown,
    submittedToken: unknown,
    binding: CsrfTokenBinding,
  ): boolean {
    if (
      typeof cookieToken !== "string" ||
      typeof submittedToken !== "string" ||
      cookieToken.length > 300 ||
      submittedToken.length > 300 ||
      !securelyEqual(cookieToken, submittedToken)
    ) {
      return false;
    }

    const separator = submittedToken.indexOf(".");

    if (
      separator < 1 ||
      submittedToken.indexOf(".", separator + 1) !== -1
    ) {
      return false;
    }

    const encodedPayload = submittedToken.slice(0, separator);
    const encodedSignature = submittedToken.slice(separator + 1);

    if (!CSRF_SIGNATURE_PATTERN.test(encodedSignature)) {
      return false;
    }

    try {
      const canonicalPayload = Buffer.from(encodedPayload, "base64url");

      if (canonicalPayload.toString("base64url") !== encodedPayload) {
        return false;
      }

      const payload = csrfPayloadSchema.parse(
        JSON.parse(canonicalPayload.toString("utf8")),
      );
      const now = this.dependencies.now().getTime();
      const age = now - payload.issuedAt;

      if (
        age < -CSRF_CLOCK_LEEWAY_MILLISECONDS ||
        age > CSRF_TOKEN_LIFETIME_MILLISECONDS
      ) {
        return false;
      }

      const expected = this.dependencies.keyRing.digest(
        payload.version,
        encodeSignedMessage(encodedPayload, binding),
      );

      return (
        expected !== null &&
        timingSafeEqual(expected, Buffer.from(encodedSignature, "base64url"))
      );
    } catch {
      return false;
    }
  }
}

export const csrfTokenService = new CsrfTokenService();
