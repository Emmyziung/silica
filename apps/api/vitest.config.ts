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
      DATABASE_URL:
        "postgresql://test_app:test_password@127.0.0.1:5432/silica_test",
      LOG_LEVEL: "silent",
      NODE_ENV: "test",
    },
    restoreMocks: true,
  },
});
