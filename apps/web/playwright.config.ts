import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  projects: [{ name: "chrome-mac11", use: { browserName: "chromium", channel: "chrome" } }],
  use: {
    baseURL: "http://silica-staff-demo.localhost:3101",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: [
    {
      command: "corepack pnpm --dir ../api e2e:serve",
      url: "http://127.0.0.1:3100/health",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "SILICA_NEXT_DIST_DIR=.next-e2e SILICA_API_ORIGIN=http://127.0.0.1:3100 TENANT_APP_ORIGIN_TEMPLATE=http://{schoolSlug}.localhost:3101 corepack pnpm exec next dev --webpack --hostname 127.0.0.1 --port 3101",
      url: "http://127.0.0.1:3101",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
