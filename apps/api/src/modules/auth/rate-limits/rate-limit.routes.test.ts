import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { csrfCookieName } from "../csrf/csrf.constants.js";
import { csrfTokenService } from "../csrf/csrf-token.js";

const schoolId = "14673458-eb67-4cb4-a840-cd133bc17769";
const tenant = { id: schoolId, slug: "rate-test", name: "Rate Test School", timezone: "Africa/Lagos" };
const tenantOrigin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", tenant.slug);
const fakeHeaderIp = "198.51.100.9";

describe("authentication throttling at the HTTP boundary", () => {
  it.each([
    ["/api/v1/auth/login", tenantOrigin, "LOGIN", { identifier: " OWNER@EXAMPLE.TEST " }, { schoolId, identifier: "owner@example.test" }],
    ["/api/v1/platform/auth/login", env.PLATFORM_APP_ORIGIN, "LOGIN", { identifier: " OWNER@EXAMPLE.TEST " }, { schoolId: null, identifier: "owner@example.test" }],
    ["/api/v1/auth/recovery/request", tenantOrigin, "RECOVERY_REQUEST", { email: " OWNER@EXAMPLE.TEST " }, { schoolId, identifier: "owner@example.test" }],
    ["/api/v1/platform/auth/recovery/request", env.PLATFORM_APP_ORIGIN, "RECOVERY_REQUEST", { email: " OWNER@EXAMPLE.TEST " }, { schoolId: null, identifier: "owner@example.test" }],
    ["/api/v1/public/schools/register", env.PUBLIC_APP_ORIGIN, "REGISTRATION", {}, undefined],
    ["/api/v1/public/schools/resend-verification", env.PUBLIC_APP_ORIGIN, "REGISTRATION", {}, undefined],
    ["/api/v1/auth/recovery/reset-password", tenantOrigin, "RECOVERY_PROOF", {}, undefined],
    ["/api/v1/platform/auth/recovery/administrator/passkey/options", env.PLATFORM_APP_ORIGIN, "RECOVERY_PROOF", {}, undefined],
    ["/api/v1/platform/auth/recovery/administrator/reset-password", env.PLATFORM_APP_ORIGIN, "RECOVERY_PROOF", {}, undefined],
  ] as const)("throttles %s before the authentication handler", async (path, origin, operation, body, account) => {
    const check = vi.fn(async () => ({ retryAfterSeconds: 67 }));
    const app = createApp({
      allowDevelopmentTenantHeader: true,
      trustedProxyIps: [],
      authRateLimiter: { check },
      schoolRepository: { findActiveBySlug: async () => tenant },
    });
    const csrf = csrfTokenService.issue({ audience: origin, sessionId: null });
    const response = await request(app).post(path)
      .set("host", new URL(origin).host)
      .set("x-school-slug", tenant.slug)
      .set("x-forwarded-for", fakeHeaderIp)
      .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${csrf}`)
      .set("origin", origin)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", csrf)
      .send({ ...body, schoolId: "user-supplied-school-is-ignored" })
      .expect(429).expect("retry-after", "67").expect("cache-control", "no-store");

    expect(check).toHaveBeenCalledExactlyOnceWith({
      operation, address: expect.stringMatching(/^(?:::ffff:)?127\.0\.0\.1$/u), ...(account ? { account } : {}),
    });
    expect(response.body.error).toMatchObject({ code: "RATE_LIMITED", message: "Too many requests. Try again later." });
  });
});
