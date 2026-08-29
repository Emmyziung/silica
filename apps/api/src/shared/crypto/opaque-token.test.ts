import { describe, expect, it } from "vitest";

import {
  digestOpaqueToken,
  generateOpaqueToken,
  InvalidOpaqueTokenError,
  OPAQUE_TOKEN_BYTES,
  parseOpaqueToken,
  secureDigestMatches,
} from "./opaque-token.js";

describe("opaque token primitives", () => {
  it("generates independent 256-bit base64url tokens", () => {
    const first = generateOpaqueToken();
    const second = generateOpaqueToken();

    expect(first).toHaveLength(43);
    expect(second).toHaveLength(43);
    expect(first).not.toBe(second);
    expect(Buffer.from(first, "base64url")).toHaveLength(OPAQUE_TOKEN_BYTES);
    expect(parseOpaqueToken(first)).toBe(first);
  });

  it("rejects malformed, padded, or incorrectly sized tokens", () => {
    for (const candidate of [
      "short",
      "A".repeat(42),
      `${"A".repeat(42)}=`,
      `${"A".repeat(42)}+`,
    ]) {
      expect(() => parseOpaqueToken(candidate)).toThrow(
        InvalidOpaqueTokenError,
      );
    }
  });

  it("digests tokens and compares fixed-size digests safely", () => {
    const token = generateOpaqueToken();
    const digest = digestOpaqueToken(token);

    expect(digest).toHaveLength(32);
    expect(digest.toString("utf8")).not.toContain(token);
    expect(secureDigestMatches(digest, digestOpaqueToken(token))).toBe(true);
    expect(
      secureDigestMatches(digest, digestOpaqueToken(generateOpaqueToken())),
    ).toBe(false);
    expect(secureDigestMatches(digest, Buffer.alloc(31))).toBe(false);
  });
});
