import { config as loadDotenv } from "dotenv";

const apiDirectory = new URL("../", import.meta.url);

loadDotenv({ path: new URL(".env", apiDirectory), quiet: true });
loadDotenv({ path: new URL(".env.migration", apiDirectory), quiet: true });

const allowedHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const forbiddenParameters = new Set(["database", "dbname", "host", "hostaddr", "port", "socket"]);

function safeTestConnection(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for the E2E test database.`);

  const url = new URL(value);
  const overridesConnection = [...url.searchParams.keys()].some((key) => forbiddenParameters.has(key.toLowerCase()));
  if (!allowedHosts.has(url.hostname) || url.pathname !== "/silica_test" || overridesConnection) {
    throw new Error(`${name} must point directly to the local silica_test database.`);
  }
  return value;
}

export function e2eEnvironment() {
  const apiPort = process.env.SILICA_E2E_API_PORT ?? "3100";
  const webPort = process.env.SILICA_E2E_WEB_PORT ?? "3101";
  return {
    ...process.env,
    NODE_ENV: process.env.SILICA_E2E_NODE_ENV === "development" ? "development" : "test",
    HOST: "127.0.0.1",
    PORT: apiPort,
    LOG_LEVEL: "warn",
    PLATFORM_APP_ORIGIN: `http://localhost:${webPort}`,
    TENANT_APP_ORIGIN_TEMPLATE: `http://{schoolSlug}.localhost:${webPort}`,
    DATABASE_URL: safeTestConnection("TEST_DATABASE_URL"),
    MANAGEMENT_DATABASE_URL: safeTestConnection("TEST_MANAGEMENT_DATABASE_URL"),
  };
}

export function migrationEnvironment() {
  safeTestConnection("TEST_DATABASE_URL");
  safeTestConnection("TEST_MANAGEMENT_DATABASE_URL");
  safeTestConnection("TEST_DATABASE_MIGRATION_URL");
  return { ...process.env, PRISMA_DATABASE_TARGET: "test" };
}

export const e2eApiDirectory = apiDirectory;
