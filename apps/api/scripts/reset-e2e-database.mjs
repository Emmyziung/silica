import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

import { e2eApiDirectory, migrationEnvironment } from "./e2e-database.mjs";

console.info("Resetting the guarded local silica_test database…");
const child = spawn("corepack", ["pnpm", "exec", "prisma", "migrate", "reset", "--force"], {
  cwd: fileURLToPath(e2eApiDirectory),
  env: migrationEnvironment(),
  stdio: "inherit",
});

const exitCode = await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
});

if (exitCode !== 0) {
  process.exitCode = exitCode;
} else {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_MIGRATION_URL });
  try {
    await client.connect();
    await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await client.query("GRANT USAGE ON SCHEMA public TO silica_tenant_runtime, silica_management_runtime");
    console.info("Restored guarded runtime schema access.");
  } finally {
    await client.end();
  }
}
