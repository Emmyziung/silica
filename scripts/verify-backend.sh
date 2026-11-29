#!/usr/bin/env bash

set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"
export PRISMA_DATABASE_TARGET=development

corepack pnpm --filter @school-saas/api exec node --input-type=module <<'JS'
import { config } from "dotenv";

config({ path: [".env", ".env.migration"], quiet: true });

const targets = {
  DATABASE_URL: "silica_dev",
  MANAGEMENT_DATABASE_URL: "silica_dev",
  DATABASE_MIGRATION_URL: "silica_dev",
  SHADOW_DATABASE_URL: "silica_shadow",
  TEST_DATABASE_URL: "silica_test",
  TEST_MANAGEMENT_DATABASE_URL: "silica_test",
  TEST_DATABASE_MIGRATION_URL: "silica_test",
};

for (const [name, database] of Object.entries(targets)) {
  const value = process.env[name];
  if (!value || !URL.canParse(value)) throw new Error(`${name} must be a local PostgreSQL URL.`);
  const url = new URL(value);
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.pathname !== `/${database}` ||
      [...url.searchParams.keys()].some((key) => ["host", "hostaddr", "port", "database", "dbname", "socket"].includes(key.toLowerCase()))) {
    throw new Error(`${name} must target the local ${database} database.`);
  }
}
JS

corepack pnpm --filter @school-saas/api prisma:validate
corepack pnpm build
corepack pnpm typecheck
corepack pnpm db:migrate:deploy
corepack pnpm db:migrate:status
corepack pnpm db:migrate:test:deploy
PRISMA_DATABASE_TARGET=test corepack pnpm db:migrate:status
corepack pnpm --filter @school-saas/api exec prisma migrate diff --from-migrations prisma/migrations --to-config-datasource --exit-code
corepack pnpm test
corepack pnpm test:integration:api
bash scripts/test-result-entry.sh

audit_status=0
corepack pnpm security:audit || audit_status=1
corepack pnpm security:audit:prod || audit_status=1
exit "$audit_status"
