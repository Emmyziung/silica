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
      DATABASE_URL: testDatabaseUrl,
      MANAGEMENT_DATABASE_URL: testManagementDatabaseUrl,
      LOG_LEVEL: "silent",
      NODE_ENV: "test",
    },
    fileParallelism: false,
    include: ["src/**/*.integration.test.ts"],
    restoreMocks: true,
  },
});
