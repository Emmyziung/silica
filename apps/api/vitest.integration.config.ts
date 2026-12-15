import { config as loadDotenv } from "dotenv";
import { defineConfig } from "vitest/config";

const result = loadDotenv({
  path: new URL(".env", import.meta.url),
  quiet: true,
});

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? result.parsed?.TEST_DATABASE_URL;
const testManagementDatabaseUrl =
  process.env.TEST_MANAGEMENT_DATABASE_URL ??
  result.parsed?.TEST_MANAGEMENT_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL is required for database integration tests.");
}

if (!testManagementDatabaseUrl) {
  throw new Error(
    "TEST_MANAGEMENT_DATABASE_URL is required for database integration tests.",
  );
}

export default defineConfig({
  test: {
    clearMocks: true,
    environment: "node",
    env: {
      AUTH_CODE_HMAC_KEYS:
        "v1=IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI",
      EMAIL_OUTBOX_ENCRYPTION_KEYS:
        "v1=MzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM",
      PUBLIC_APP_ORIGIN: "http://public.localhost:3000",
      PLATFORM_APP_ORIGIN: "http://operator.localhost:3000",
      PLATFORM_WEBAUTHN_RP_ID: "operator.localhost",
      WEBAUTHN_RP_ID: "localhost",
      TENANT_APP_ORIGIN_TEMPLATE: "http://{schoolSlug}.localhost:3000",
      DATABASE_URL: testDatabaseUrl,
      MANAGEMENT_DATABASE_URL: testManagementDatabaseUrl,
      LOG_LEVEL: process.env.SILICA_DISPOSABLE_TEST_DB === "1" ? "error" : "silent",
      NODE_ENV: "test",
    },
    fileParallelism: false,
    include: ["src/**/*.integration.test.ts"],
    restoreMocks: true,
  },
});
