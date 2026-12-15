import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { csrfCookieName } from "./modules/auth/csrf/csrf.constants.js";
import { csrfTokenService } from "./modules/auth/csrf/csrf-token.js";
import { rateLimitService } from "./modules/auth/rate-limits/rate-limit.service.js";

vi.mock("./config/env.js", async (importOriginal) => {
  const configuration = await importOriginal<typeof import("./config/env.js")>();
  return {
    ...configuration,
    env: {
      ...configuration.env,
      NODE_ENV: "production",
      TRUSTED_PROXY_IPS: ["127.0.0.1", "192.0.2.10"],
      TENANT_BASE_DOMAIN: "schools.example.test",
      TENANT_APP_ORIGIN_TEMPLATE: "https://{schoolSlug}.schools.example.test",
      PUBLIC_APP_ORIGIN: "https://www.example.test",
      PLATFORM_APP_ORIGIN: "https://console.silica-ops.test",
      POSTMARK_WEBHOOK_USERNAME: "test-webhook-user",
      POSTMARK_WEBHOOK_PASSWORD: "test-webhook-password-for-local-tests",
      POSTMARK_WEBHOOK_ALLOWED_IPS: ["203.0.113.10"],
    },
  };
});

const school = {
  id: "14673458-eb67-4cb4-a840-cd133bc17769", slug: "greenfield", name: "Greenfield School", timezone: "Africa/Lagos",
};

function application(options: Parameters<typeof createApp>[0] = {}) {
  return createApp({ boundaryAudit: { record: async () => {} }, ...options });
}

describe("production HTTP security", () => {
  it("rejects plaintext API traffic and ignores forwarded headers from an unlisted peer", async () => {
    const findActiveBySlug = vi.fn();
    const app = application({ trustedProxyIps: ["192.0.2.10"], schoolRepository: { findActiveBySlug } });
    const response = await request(app).get("/api/v1/auth/csrf-token")
      .set("x-forwarded-host", "greenfield.schools.example.test")
      .set("x-forwarded-proto", "https").set("x-forwarded-for", "203.0.113.10")
      .expect(403).expect("cache-control", "no-store");
    expect(response.body.error).toMatchObject({ code: "HTTPS_REQUIRED" });
    expect(response.headers["strict-transport-security"]).toBeUndefined();
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(findActiveBySlug).not.toHaveBeenCalled();
    await request(app).get("/health").expect(200);
  });

  it("serves HTTPS security headers and secure cookies for the hostname supplied by a trusted proxy", async () => {
    const findActiveBySlug = vi.fn(async () => school);
    const response = await request(application({ schoolRepository: { findActiveBySlug } }))
      .get("/api/v1/auth/csrf-token").set("host", "internal.example.test")
      .set("x-forwarded-host", "greenfield.schools.example.test").set("x-forwarded-proto", "https")
      .expect(200).expect("strict-transport-security", "max-age=31536000")
      .expect("x-content-type-options", "nosniff").expect("referrer-policy", "no-referrer")
      .expect("content-security-policy", /frame-ancestors 'none'/u).expect("cache-control", "no-store");
    expect(findActiveBySlug).toHaveBeenCalledExactlyOnceWith("greenfield");
    expect(String(response.headers["set-cookie"])).toMatch(/^__Host-silica\.csrf=/u);
    expect(String(response.headers["set-cookie"])).toContain("Secure");
    expect(String(response.headers["set-cookie"])).not.toContain("Domain=");
  });

  it("preserves security headers before body parsing and keeps the development tenant override disabled", async () => {
    const findActiveBySlug = vi.fn();
    const app = application({ allowDevelopmentTenantHeader: true, schoolRepository: { findActiveBySlug } });
    await request(app).get("/api/v1/auth/csrf-token").set("x-school-slug", school.slug)
      .set("x-forwarded-proto", "https").expect(404).expect("cache-control", "no-store");
    expect(findActiveBySlug).not.toHaveBeenCalled();
    await request(app).post("/api/v1/platform/auth/login").set("Content-Type", "application/json")
      .set("x-forwarded-host", new URL(env.PLATFORM_APP_ORIGIN).host)
      .set("x-forwarded-proto", "https").send('{"invalid":').expect(400)
      .expect("cache-control", "no-store").expect("strict-transport-security", "max-age=31536000");
  });

  it.each([
    ["x-forwarded-host", "greenfield.schools.example.test,other.schools.example.test"],
    ["x-forwarded-proto", "https,http"],
    ["x-forwarded-for", "203.0.113.10,not-an-ip"],
  ] as const)("rejects invalid %s even from a trusted proxy", async (header, value) => {
    const response = await request(application()).get("/api/v1/public/csrf-token")
      .set("x-forwarded-proto", "https").set(header, value).expect(400).expect("cache-control", "no-store");
    expect(response.body.error).toMatchObject({ code: "BAD_REQUEST" });
    expect(response.headers["strict-transport-security"]).toBeUndefined();
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("uses the first untrusted hop as the client and keeps CORS credentials disabled", async () => {
    const check = vi.fn(async () => ({ retryAfterSeconds: 30 }));
    const app = application({ authRateLimiter: { check } });
    const origin = env.PLATFORM_APP_ORIGIN;
    const token = csrfTokenService.issue({ audience: origin, sessionId: null });
    const login = (requestOrigin: string) => request(app).post("/api/v1/platform/auth/login")
      .set("x-forwarded-host", new URL(origin).host)
      .set("x-forwarded-proto", "https").set("x-forwarded-for", "203.0.113.77, 198.51.100.20, 192.0.2.10")
      .set("origin", requestOrigin).set("sec-fetch-site", "same-origin")
      .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${token}`).set("x-csrf-token", token)
      .send({ identifier: "admin@example.test", password: "test-password" });
    const denied = await login("https://unrelated.example.test").expect(403);
    expect(check).not.toHaveBeenCalled();
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
    expect(denied.headers["access-control-allow-credentials"]).toBeUndefined();
    const preflight = await request(app)
      .options("/api/v1/platform/auth/login")
      .set("x-forwarded-host", new URL(origin).host)
      .set("x-forwarded-proto", "https")
      .set("origin", "https://unrelated.example.test")
      .set("access-control-request-method", "POST")
      .set("access-control-request-headers", "x-csrf-token")
      .expect(200);
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
    expect(preflight.headers["access-control-allow-credentials"]).toBeUndefined();
    await login(origin).expect(429).expect("retry-after", "30");
    expect(check).toHaveBeenCalledExactlyOnceWith({
      operation: "LOGIN", address: "198.51.100.20", account: { schoolId: null, identifier: "admin@example.test" },
    });
  });

  it("serves public and platform endpoints on their own trusted hosts", async () => {
    const platformAuthentication = vi.fn();
    const app = application({ platformAuthentication });
    const onHost = (path: string, origin: string) => request(app).get(path)
      .set("x-forwarded-proto", "https").set("x-forwarded-host", new URL(origin).host);

    await onHost("/api/v1/public/csrf-token", env.PUBLIC_APP_ORIGIN).expect(200);
    await onHost("/api/v1/platform/auth/csrf-token", env.PLATFORM_APP_ORIGIN).expect(200);
    await onHost("/api/v1/public/csrf-token", env.PLATFORM_APP_ORIGIN).expect(404);
    for (const origin of [env.PUBLIC_APP_ORIGIN, "https://greenfield.schools.example.test"]) {
      const response = await onHost("/api/v1/platform/auth/me", origin)
        .set("origin", env.PLATFORM_APP_ORIGIN).expect(404);
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
    expect(platformAuthentication).not.toHaveBeenCalled();
  });

  it("applies the Postmark IP list to the client address behind the trusted proxy", async () => {
    const app = application();
    const basic = `Basic ${Buffer.from(`${env.POSTMARK_WEBHOOK_USERNAME}:${env.POSTMARK_WEBHOOK_PASSWORD}`).toString("base64")}`;
    const webhook = (addresses: string) => request(app).post("/api/v1/webhooks/postmark")
      .set("x-forwarded-proto", "https").set("x-forwarded-for", addresses)
      .set("authorization", basic).set("Content-Type", "application/json").send('{"invalid":');
    await webhook("203.0.113.10, 198.51.100.20").expect(401);
    await webhook("203.0.113.10, 192.0.2.10").expect(400).expect("cache-control", "no-store");
  });

  it("denies cross-origin academic writes before charging a request budget", async () => {
    const check = vi.spyOn(rateLimitService, "checkProtected");
    const sessionId = "14673458-eb67-4cb4-a840-cd133bc17770";
    const app = application({
      schoolRepository: { findActiveBySlug: async () => school },
      tenantAuthentication: (incoming, _response, next) => {
        Object.defineProperty(incoming, "auth", { value: { sessionId, userId: sessionId, schoolId: school.id, role: "TEACHER" } });
        next();
      },
    });
    const token = csrfTokenService.issue({ audience: "https://greenfield.schools.example.test", sessionId });
    const path = `/api/v1/academic/result-entry/terms/${school.id}/offerings/${school.id}/results/${school.id}`;
    const denied = await request(app).put(path).set("x-forwarded-proto", "https")
      .set("x-forwarded-host", "greenfield.schools.example.test").set("origin", "https://other.example.test")
      .set("sec-fetch-site", "cross-site").set("x-csrf-token", token)
      .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${token}`).send({ revision: 0, scores: [] })
      .expect(403).expect("cache-control", "no-store");
    expect(denied.body.error).toMatchObject({ code: "CSRF_VALIDATION_FAILED" });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
  });
});
