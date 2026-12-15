import { describe, expect, it } from "vitest";

import { parseEnvironment } from "./env.js";

const validDatabaseEnvironment = {
  AUTH_CODE_HMAC_KEYS:
    "v1=ERERERERERERERERERERERERERERERERERERERERERE",
  RATE_LIMIT_HMAC_KEYS: `v1=${Buffer.alloc(32, 102).toString("base64url")}`,
  CSRF_HMAC_KEYS:
    "v1=IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI",
  EMAIL_OUTBOX_ENCRYPTION_KEYS:
    "v1=MzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM",
  MFA_TOTP_ENCRYPTION_KEYS:
    "v1=REREREREREREREREREREREREREREREREREREREREREQ",
  MFA_RECOVERY_CODE_HMAC_KEYS:
    "v1=VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU",
  WEBAUTHN_RP_ID: "example.com",
  TRUSTED_PROXY_IPS: "192.0.2.10",
  PLATFORM_APP_ORIGIN: "http://localhost:3000",
  TENANT_APP_ORIGIN_TEMPLATE: "http://{schoolSlug}.localhost:3000",
  DATABASE_URL:
    "postgresql://app_user:app_password@127.0.0.1:5432/silica_test",
  MANAGEMENT_DATABASE_URL:
    "postgresql://management_user:management_password@127.0.0.1:5432/silica_test",
};

const productionEnvironment = {
  ...validDatabaseEnvironment,
  NODE_ENV: "production",
  TENANT_BASE_DOMAIN: "Schools.Example.COM",
  PUBLIC_APP_ORIGIN: "https://app.example.com",
  PLATFORM_APP_ORIGIN: "https://ops.example.net",
  PLATFORM_WEBAUTHN_RP_ID: "ops.example.net",
  TENANT_APP_ORIGIN_TEMPLATE: "https://{schoolSlug}.schools.example.com",
  DATABASE_URL: validDatabaseEnvironment.DATABASE_URL + "?sslmode=verify-full",
  MANAGEMENT_DATABASE_URL: validDatabaseEnvironment.MANAGEMENT_DATABASE_URL + "?sslmode=verify-full",
  POSTMARK_SERVER_TOKEN: "postmark-server-token-placeholder",
  POSTMARK_FROM_EMAIL: "auth@example.com",
  POSTMARK_WEBHOOK_USERNAME: "postmark-webhook-user",
  POSTMARK_WEBHOOK_PASSWORD: "postmark-webhook-password-placeholder",
  POSTMARK_WEBHOOK_ALLOWED_IPS: "3.134.147.250, 50.31.156.6",
};

describe("environment configuration", () => {
  it("accepts complete PostgreSQL connection URLs", () => {
    const environment = parseEnvironment(validDatabaseEnvironment);

    expect(environment.DATABASE_URL).toBe(
      validDatabaseEnvironment.DATABASE_URL,
    );
    expect(environment.MANAGEMENT_DATABASE_URL).toBe(
      validDatabaseEnvironment.MANAGEMENT_DATABASE_URL,
    );
    expect(environment.DATABASE_POOL_MAX).toBe(10);
  });

  it("rejects a non-PostgreSQL database URL", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        DATABASE_URL: "https://example.com/silica_test",
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects a database URL without credentials", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        DATABASE_URL: "postgresql://127.0.0.1:5432/silica_test",
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it("requires a separate management database URL", () => {
    const { MANAGEMENT_DATABASE_URL: _omitted, ...environment } =
      validDatabaseEnvironment;

    expect(() => parseEnvironment(environment)).toThrow(
      /MANAGEMENT_DATABASE_URL/,
    );
  });

  it("rejects malformed or undersized authentication HMAC keys", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        AUTH_CODE_HMAC_KEYS: "v1=dG9vLXNob3J0",
      }),
    ).toThrow(/AUTH_CODE_HMAC_KEYS/);
  });

  it("requires a separate CSRF signing key in production", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        NODE_ENV: "production",
        TENANT_BASE_DOMAIN: "schools.example.com",
        PLATFORM_APP_ORIGIN: "https://app.example.com",
        TENANT_APP_ORIGIN_TEMPLATE:
          "https://{schoolSlug}.schools.example.com",
        CSRF_HMAC_KEYS: validDatabaseEnvironment.AUTH_CODE_HMAC_KEYS,
        POSTMARK_SERVER_TOKEN: "postmark-server-token-placeholder",
        POSTMARK_FROM_EMAIL: "auth@example.com",
        POSTMARK_WEBHOOK_USERNAME: "postmark-webhook-user",
        POSTMARK_WEBHOOK_PASSWORD: "postmark-webhook-password-placeholder",
        POSTMARK_WEBHOOK_ALLOWED_IPS: "3.134.147.250",
      }),
    ).toThrow(/CSRF_HMAC_KEYS/);
  });

  it("rejects production reuse of an authentication key for rate-limit buckets", () => {
    expect(() => parseEnvironment({
      ...validDatabaseEnvironment,
      NODE_ENV: "production",
      RATE_LIMIT_HMAC_KEYS: validDatabaseEnvironment.AUTH_CODE_HMAC_KEYS,
    })).toThrow(/RATE_LIMIT_HMAC_KEYS/);
  });

  it("requires a canonical tenant base domain in production", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        NODE_ENV: "production",
      }),
    ).toThrow(/TENANT_BASE_DOMAIN/);

    const environment = parseEnvironment(productionEnvironment);

    expect(environment.TENANT_BASE_DOMAIN).toBe("schools.example.com");
    expect(environment.POSTMARK_WEBHOOK_ALLOWED_IPS).toEqual([
      "3.134.147.250",
      "50.31.156.6",
    ]);
  });

  it("requires certificate and hostname verification for both production database roles", () => {
    const insecure = {
      ...productionEnvironment,
      DATABASE_URL: validDatabaseEnvironment.DATABASE_URL + "?sslmode=require",
      MANAGEMENT_DATABASE_URL: productionEnvironment.MANAGEMENT_DATABASE_URL + "&sslmode=disable",
    };
    expect(() => parseEnvironment(insecure)).toThrow(/DATABASE_URL.*sslmode=verify-full.*MANAGEMENT_DATABASE_URL.*sslmode=verify-full/u);
    expect(() => parseEnvironment({ ...productionEnvironment, NODE_TLS_REJECT_UNAUTHORIZED: "0" }))
      .toThrow(/NODE_TLS_REJECT_UNAUTHORIZED/u);
  });

  it("keeps the school RP ID and requires a separate operator RP ID in production", () => {
    expect(parseEnvironment(productionEnvironment)).toMatchObject({
      WEBAUTHN_RP_ID: "example.com", PLATFORM_WEBAUTHN_RP_ID: "ops.example.net",
    });
    expect(() => parseEnvironment({ ...productionEnvironment, PLATFORM_WEBAUTHN_RP_ID: "example.com" }))
      .toThrow(/PLATFORM_WEBAUTHN_RP_ID/u);
    expect(() => parseEnvironment({
      ...productionEnvironment,
      PLATFORM_APP_ORIGIN: "https://ops.example.com",
      PLATFORM_WEBAUTHN_RP_ID: "ops.example.com",
    })).toThrow(/PLATFORM_WEBAUTHN_RP_ID/u);
  });

  it("requires trusted HTTPS origins and Postmark controls in production", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        NODE_ENV: "production",
        TENANT_BASE_DOMAIN: "schools.example.com",
      }),
    ).toThrow(/POSTMARK_SERVER_TOKEN|HTTPS/);
  });

  it("requires explicit proxy IPs in production", () => {
    const { TRUSTED_PROXY_IPS: _omitted, ...environment } = validDatabaseEnvironment;
    expect(() => parseEnvironment({ ...environment, NODE_ENV: "production" })).toThrow(/TRUSTED_PROXY_IPS/);
    for (const value of ["true", "192.0.2.0/24", "edge.example.com"]) {
      expect(() => parseEnvironment({ ...environment, TRUSTED_PROXY_IPS: value })).toThrow(/TRUSTED_PROXY_IPS/);
    }
  });

  it("rejects a production tenant origin that disagrees with tenant routing", () => {
    expect(() => parseEnvironment({
      ...validDatabaseEnvironment, NODE_ENV: "production", TENANT_BASE_DOMAIN: "schools.example.com",
      TENANT_APP_ORIGIN_TEMPLATE: "https://school-{schoolSlug}.schools.example.com",
    })).toThrow(/TENANT_APP_ORIGIN_TEMPLATE.*tenant routing domain/);
  });

  it("rejects malformed webhook allowlists", () => {
    expect(() =>
      parseEnvironment({
        ...validDatabaseEnvironment,
        POSTMARK_WEBHOOK_ALLOWED_IPS: "3.134.147.250,not-an-ip",
      }),
    ).toThrow(/POSTMARK_WEBHOOK_ALLOWED_IPS/);
  });
});
