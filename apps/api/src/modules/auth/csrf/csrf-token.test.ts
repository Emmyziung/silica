import { describe, expect, it } from "vitest";

import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { CsrfTokenService } from "./csrf-token.js";

const ACTIVE_KEY = "ERERERERERERERERERERERERERERERERERERERERERE";
const RETIRED_KEY = "IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI";
const binding = {
  audience: "https://greenfield.schools.example.test",
  sessionId: "94ac5f97-d4b2-4016-80cc-a4f5390c6ae0",
};

function createService(
  now: Date,
  configuration = `v2=${ACTIVE_KEY},v1=${RETIRED_KEY}`,
): CsrfTokenService {
  return new CsrfTokenService({
    generateNonce: () => "A".repeat(43),
    keyRing: new VersionedHmacKeyRing(configuration),
    now: () => now,
  });
}

describe("signed double-submit CSRF tokens", () => {
  it("accepts an unchanged cookie/header pair for the exact audience and session", () => {
    const service = createService(new Date("2026-09-01T10:00:00.000Z"));
    const token = service.issue(binding);

    expect(service.verify(token, token, binding)).toBe(true);
    expect(token).not.toContain(binding.sessionId);
  });

  it("rejects tampering, a mismatched double-submit value, and context reuse", () => {
    const service = createService(new Date("2026-09-01T10:00:00.000Z"));
    const token = service.issue(binding);

    expect(service.verify(token, `${token.slice(0, -1)}B`, binding)).toBe(false);
    expect(service.verify(token, token, { ...binding, sessionId: null })).toBe(
      false,
    );
    expect(
      service.verify(token, token, {
        ...binding,
        audience: "https://another-school.example.test",
      }),
    ).toBe(false);
  });

  it("expires tokens and rejects tokens issued materially in the future", () => {
    let now = new Date("2026-09-01T10:00:00.000Z");
    const service = new CsrfTokenService({
      generateNonce: () => "B".repeat(43),
      keyRing: new VersionedHmacKeyRing(`v1=${ACTIVE_KEY}`),
      now: () => now,
    });
    const token = service.issue(binding);

    now = new Date("2026-09-01T12:00:00.001Z");
    expect(service.verify(token, token, binding)).toBe(false);

    now = new Date("2026-09-01T09:59:29.999Z");
    expect(service.verify(token, token, binding)).toBe(false);
  });

  it("accepts a retained signing key during rotation", () => {
    const issuedAt = new Date("2026-09-01T10:00:00.000Z");
    const oldService = createService(issuedAt, `v1=${RETIRED_KEY}`);
    const token = oldService.issue(binding);
    const rotatedService = createService(
      new Date("2026-09-01T10:01:00.000Z"),
    );

    expect(rotatedService.verify(token, token, binding)).toBe(true);
  });
});
