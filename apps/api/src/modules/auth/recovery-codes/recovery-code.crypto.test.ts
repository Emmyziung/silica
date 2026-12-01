import { describe, expect, it } from "vitest";

import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import {
  generateProtectedRecoveryCodeSet,
  generateRecoveryCode,
  parseRecoveryCode,
  protectRecoveryCode,
  verifyRecoveryCodeDigest,
} from "./recovery-code.crypto.js";

const USER_ID = "68bf9bf4-d63a-4f61-b83f-cfdb9527e325";
const SCHOOL_ID = "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f";

function encodedKey(fill: number): string {
  return Buffer.alloc(32, fill).toString("base64url");
}

describe("recovery-code cryptography", () => {
  it("generates ten unique 160-bit, human-readable codes", () => {
    const keyRing = new VersionedHmacKeyRing(`v1=${encodedKey(18)}`);
    const protectedCodes = generateProtectedRecoveryCodeSet(
      USER_ID,
      SCHOOL_ID,
      keyRing,
    );

    expect(protectedCodes).toHaveLength(10);
    expect(new Set(protectedCodes.map(({ code }) => code))).toHaveLength(10);
    for (const protectedCode of protectedCodes) {
      expect(protectedCode.code).toMatch(/^(?:[a-z]+ ){14}[a-z]+$/u);
      expect(protectedCode.digest).toHaveLength(32);
      expect(protectedCode.keyVersion).toBe("v1");
    }
  });

  it("normalizes valid input and rejects malformed codes", () => {
    const code = generateRecoveryCode(() => Buffer.alloc(20, 0xab));

    expect(parseRecoveryCode(`  ${code.toUpperCase().replaceAll(" ", "  ")}  `)).toBe(code);
    expect(parseRecoveryCode("abcdef12-abcdef12-abcdef12-abcdef12-abcdef12")).toBe("ABCDEF12-ABCDEF12-ABCDEF12-ABCDEF12-ABCDEF12");
    expect(() => parseRecoveryCode("ABCD-1234")).toThrow(/malformed/u);
  });

  it("binds keyed digests to the user and tenant", () => {
    const keyRing = new VersionedHmacKeyRing(`v1=${encodedKey(29)}`);
    const code = generateRecoveryCode(() => Buffer.alloc(20, 0xcd));
    const protectedCode = protectRecoveryCode(
      USER_ID,
      SCHOOL_ID,
      code,
      keyRing,
    );
    const verification = {
      code,
      digest: protectedCode.digest,
      keyVersion: protectedCode.keyVersion,
    };

    expect(
      verifyRecoveryCodeDigest(
        { userId: USER_ID, schoolId: SCHOOL_ID, ...verification },
        keyRing,
      ),
    ).toBe(true);
    expect(
      verifyRecoveryCodeDigest(
        {
          userId: "b9459578-cb29-4553-953b-937c688046f3",
          schoolId: SCHOOL_ID,
          ...verification,
        },
        keyRing,
      ),
    ).toBe(false);
    expect(
      verifyRecoveryCodeDigest(
        { userId: USER_ID, schoolId: null, ...verification },
        keyRing,
      ),
    ).toBe(false);
  });

  it("verifies retained versions after an HMAC key rotation", () => {
    const oldKeys = new VersionedHmacKeyRing(`v1=${encodedKey(40)}`);
    const rotatedKeys = new VersionedHmacKeyRing(
      `v2=${encodedKey(41)},v1=${encodedKey(40)}`,
    );
    const code = generateRecoveryCode(() => Buffer.alloc(20, 0xef));
    const protectedCode = protectRecoveryCode(USER_ID, null, code, oldKeys);

    expect(
      verifyRecoveryCodeDigest(
        {
          userId: USER_ID,
          schoolId: null,
          code,
          digest: protectedCode.digest,
          keyVersion: protectedCode.keyVersion,
        },
        rotatedKeys,
      ),
    ).toBe(true);
  });
});
