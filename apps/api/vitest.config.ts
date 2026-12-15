import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    clearMocks: true,
    environment: "node",
    exclude: [
      ...configDefaults.exclude,
      "src/**/*.integration.test.ts",
    ],
    include: ["src/**/*.test.ts"],
    env: {
      AUTH_CODE_HMAC_KEYS:
        "v1=ERERERERERERERERERERERERERERERERERERERERERE",
      EMAIL_OUTBOX_ENCRYPTION_KEYS:
        "v1=MzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM",
      PUBLIC_APP_ORIGIN: "http://public.localhost:3000",
      PLATFORM_APP_ORIGIN: "http://operator.localhost:3000",
      PLATFORM_WEBAUTHN_RP_ID: "operator.localhost",
      WEBAUTHN_RP_ID: "localhost",
      TENANT_APP_ORIGIN_TEMPLATE: "http://{schoolSlug}.localhost:3000",
      DATABASE_URL:
        "postgresql://test_app:test_password@127.0.0.1:5432/silica_test",
      LOG_LEVEL: "silent",
      NODE_ENV: "test",
    },
    restoreMocks: true,
  },
});
