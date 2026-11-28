import {
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { describe, expect, it } from "vitest";

import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { assertRecentAuthentication } from "./mfa-completion.js";

const NOW = new Date("2026-09-03T08:00:00.000Z");

function context(
  overrides: Partial<AuthenticatedRequestContext> = {},
): AuthenticatedRequestContext {
  return {
    sessionId: "70e32f15-044a-43d6-84cb-959417e5bf59",
    userId: "68bf9bf4-d63a-4f61-b83f-cfdb9527e325",
    schoolId: "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f",
    role: UserRole.SCHOOL_ADMIN,
    passwordAuthenticatedAt: new Date(NOW.getTime() - 2 * 60_000).toISOString(),
    mfaAuthenticatedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    mfaMethod: AuthenticationMfaMethod.PASSKEY,
    ...overrides,
  };
}

describe("recent authentication", () => {
  it("accepts password plus MFA from the previous ten minutes", () => {
    expect(() => assertRecentAuthentication(context(), NOW)).not.toThrow();
  });

  it("rejects a missing MFA proof", () => {
    expect(() =>
      assertRecentAuthentication(
        context({ mfaAuthenticatedAt: null, mfaMethod: null }),
        NOW,
      ),
    ).toThrow(/recent password and multi-factor/iu);
  });

  it("rejects stale password or stale MFA proof", () => {
    expect(() =>
      assertRecentAuthentication(
        context({
          passwordAuthenticatedAt: new Date(
            NOW.getTime() - 10 * 60_000 - 1,
          ).toISOString(),
        }),
        NOW,
      ),
    ).toThrow(/recent password and multi-factor/iu);
    expect(() =>
      assertRecentAuthentication(
        context({
          mfaAuthenticatedAt: new Date(
            NOW.getTime() - 10 * 60_000 - 1,
          ).toISOString(),
        }),
        NOW,
      ),
    ).toThrow(/recent password and multi-factor/iu);
  });

  it("rejects MFA recorded before the password re-verification", () => {
    expect(() =>
      assertRecentAuthentication(
        context({
          passwordAuthenticatedAt: new Date(NOW.getTime() - 60_000).toISOString(),
          mfaAuthenticatedAt: new Date(NOW.getTime() - 2 * 60_000).toISOString(),
        }),
        NOW,
      ),
    ).toThrow(/recent password and multi-factor/iu);
  });
});
