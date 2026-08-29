import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import { describe, expect, it } from "vitest";

import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import {
  digestAuthenticationChallengeTarget,
  digestEmailOwnershipCode,
  digestTokenChallenge,
  generateEmailOwnershipCode,
  parseEmailOwnershipCode,
} from "./authentication-challenge.crypto.js";

const keyRing = new VersionedHmacKeyRing(
  `v1=${Buffer.alloc(32, 7).toString("base64url")}`,
);
const binding = {
  challengeId: "638ad275-45f7-4b02-a1c6-8a137cc27a17",
  flowId: "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
  userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
  schoolId: "24f6babb-d5eb-4e93-b2d5-c257d31a14e1",
  purpose: AuthenticationChallengePurpose.EMAIL_CHANGE_NEW,
  targetDigest: digestAuthenticationChallengeTarget("new@example.test"),
};

describe("authentication challenge cryptography", () => {
  it("binds both token and HMAC code digests to the complete context", () => {
    const tokenDigest = digestTokenChallenge(binding, "A".repeat(43));
    const codeDigest = digestEmailOwnershipCode(
      binding,
      "00123456",
      keyRing,
    );
    const differentTarget = {
      ...binding,
      targetDigest: digestAuthenticationChallengeTarget("other@example.test"),
    };

    expect(tokenDigest).toHaveLength(32);
    expect(codeDigest?.keyVersion).toBe("v1");
    expect(codeDigest?.digest).toHaveLength(32);
    expect(digestTokenChallenge(differentTarget, "A".repeat(43))).not.toEqual(
      tokenDigest,
    );
    expect(
      digestEmailOwnershipCode(
        differentTarget,
        "00123456",
        keyRing,
      )?.digest,
    ).not.toEqual(codeDigest?.digest);
  });

  it("generates and validates exactly eight decimal digits", () => {
    expect(generateEmailOwnershipCode(() => 123)).toBe("00000123");
    expect(parseEmailOwnershipCode("00000123")).toBe("00000123");

    for (const candidate of ["1234567", "123456789", "1234 678", 12345678]) {
      expect(() => parseEmailOwnershipCode(candidate)).toThrow();
    }
  });
});
