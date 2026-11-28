import { Secret } from "otpauth";
import { describe, expect, it } from "vitest";

import {
  PayloadDecryptionError,
  VersionedAeadKeyRing,
} from "../../../shared/crypto/versioned-aead.js";
import {
  createTotpEnrollment,
  decryptTotpSecret,
  matchTotpTimeStep,
} from "./totp.crypto.js";

const USER_ID = "68bf9bf4-d63a-4f61-b83f-cfdb9527e325";
const SCHOOL_ID = "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f";
const RFC_6238_SHA1_SECRET = Buffer.from("12345678901234567890", "ascii");

function encodedKey(fill: number): string {
  return Buffer.alloc(32, fill).toString("base64url");
}

describe("TOTP cryptography", () => {
  it("matches the six-digit form of the RFC 6238 SHA-1 vector", () => {
    expect(
      matchTotpTimeStep(
        RFC_6238_SHA1_SECRET,
        "287082",
        new Date(59_000),
      ),
    ).toBe(1n);
  });

  it("accepts exactly one adjacent time step on either side", () => {
    const currentTime = new Date(89_000);

    expect(matchTotpTimeStep(RFC_6238_SHA1_SECRET, "287082", currentTime))
      .toBe(1n);
    expect(matchTotpTimeStep(RFC_6238_SHA1_SECRET, "359152", currentTime))
      .toBe(2n);
    expect(matchTotpTimeStep(RFC_6238_SHA1_SECRET, "969429", currentTime))
      .toBe(3n);
    expect(matchTotpTimeStep(RFC_6238_SHA1_SECRET, "755224", currentTime))
      .toBeNull();
  });

  it("encrypts the secret with account-bound authenticated encryption", () => {
    const keyRing = new VersionedAeadKeyRing(`v1=${encodedKey(17)}`);
    const enrollment = createTotpEnrollment({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      email: "administrator@example.com",
      issuer: "Silica School",
      keyRing,
    });
    const decrypted = decryptTotpSecret({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      encrypted: enrollment.encrypted,
      keyRing,
    });

    try {
      expect(decrypted).toEqual(Buffer.from(Secret.fromBase32(enrollment.secret).bytes));
      expect(enrollment.uri).toContain("algorithm=SHA1");
      expect(enrollment.uri).toContain("digits=6");
      expect(enrollment.uri).toContain("period=30");
    } finally {
      decrypted.fill(0);
    }

    expect(() =>
      decryptTotpSecret({
        userId: USER_ID,
        schoolId: "47d80e76-ecda-4d38-9fac-4fcd29c7ac12",
        encrypted: enrollment.encrypted,
        keyRing,
      }),
    ).toThrow(PayloadDecryptionError);
  });

  it("decrypts retained key versions and rejects tampering", () => {
    const originalKeys = new VersionedAeadKeyRing(`v1=${encodedKey(33)}`);
    const rotatedKeys = new VersionedAeadKeyRing(
      `v2=${encodedKey(44)},v1=${encodedKey(33)}`,
    );
    const enrollment = createTotpEnrollment({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      email: "administrator@example.com",
      issuer: "Silica School",
      keyRing: originalKeys,
    });
    const decrypted = decryptTotpSecret({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      encrypted: enrollment.encrypted,
      keyRing: rotatedKeys,
    });
    decrypted.fill(0);

    const tampered = {
      ...enrollment.encrypted,
      tag: Buffer.from(enrollment.encrypted.tag),
    };
    tampered.tag[0] = (tampered.tag[0] ?? 0) ^ 1;

    expect(() =>
      decryptTotpSecret({
        userId: USER_ID,
        schoolId: SCHOOL_ID,
        encrypted: tampered,
        keyRing: rotatedKeys,
      }),
    ).toThrow(PayloadDecryptionError);
  });
});
