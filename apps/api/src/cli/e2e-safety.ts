import { env } from "../config/env.js";

const allowedHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const forbiddenParameters = new Set(["database", "dbname", "host", "hostaddr", "port", "socket"]);

export function requireE2eDatabase(): void {
  if (env.NODE_ENV !== "test") throw new Error("This command requires NODE_ENV=test.");
  for (const connection of [env.DATABASE_URL, env.MANAGEMENT_DATABASE_URL]) {
    const url = new URL(connection);
    const overridesConnection = [...url.searchParams.keys()].some((key) => forbiddenParameters.has(key.toLowerCase()));
    if (!allowedHosts.has(url.hostname) || url.pathname !== "/silica_test" || overridesConnection) {
      throw new Error("This command requires guarded local silica_test runtime connections.");
    }
  }
}
