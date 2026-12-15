#!/usr/bin/env bash

set -euo pipefail
umask 077

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

postgres_bin="${POSTGRES_BIN:-/Library/PostgreSQL/17/bin}"
if [[ ! -x "$postgres_bin/initdb" ]] && command -v pg_config >/dev/null; then
  postgres_bin="$(pg_config --bindir)"
fi
if [[ ! -x "$postgres_bin/initdb" || ! -x "$postgres_bin/pg_ctl" || ! -x "$postgres_bin/psql" ]]; then
  echo "Set POSTGRES_BIN to the directory containing initdb, pg_ctl, and psql." >&2
  exit 1
fi

# Use a short socket path to stay within PostgreSQL's Unix socket path limit.
test_directory="$(mktemp -d /tmp/silica-results.XXXXXX)"
cleanup() {
  "$postgres_bin/pg_ctl" -D "$test_directory/data" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf "$test_directory"
}
trap cleanup EXIT

test_port="$(node -e '
  const server = require("node:net").createServer();
  server.listen(0, "127.0.0.1", () => {
    console.log(server.address().port);
    server.close();
  });
')"
tenant_password="$(openssl rand -hex 24)"
management_password="$(openssl rand -hex 24)"
migration_password="$(openssl rand -hex 24)"

"$postgres_bin/initdb" -D "$test_directory/data" -U silica_fixture_admin --auth-local=trust \
  --auth-host=scram-sha-256 --no-locale -E UTF8 >/dev/null
"$postgres_bin/pg_ctl" -D "$test_directory/data" -l "$test_directory/postgres.log" \
  -o "-c listen_addresses=127.0.0.1 -p $test_port -k $test_directory" -w start >/dev/null
"$postgres_bin/psql" -Xq -v ON_ERROR_STOP=1 -h "$test_directory" -p "$test_port" -U silica_fixture_admin postgres <<SQL
CREATE ROLE silica_tenant_runtime NOLOGIN;
CREATE ROLE silica_management_runtime NOLOGIN;
CREATE ROLE silica_fixture_app LOGIN PASSWORD '$tenant_password';
CREATE ROLE silica_fixture_management LOGIN PASSWORD '$management_password';
CREATE ROLE silica_fixture_migrator LOGIN PASSWORD '$migration_password';
GRANT silica_tenant_runtime TO silica_fixture_app;
GRANT silica_management_runtime TO silica_fixture_management;
CREATE DATABASE silica_result_entry_test OWNER silica_fixture_migrator;
REVOKE CONNECT, TEMPORARY ON DATABASE silica_result_entry_test FROM PUBLIC;
GRANT CONNECT ON DATABASE silica_result_entry_test TO silica_fixture_app, silica_fixture_management;
\connect silica_result_entry_test
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
SQL

export TEST_DATABASE_URL="postgresql://silica_fixture_app:$tenant_password@127.0.0.1:$test_port/silica_result_entry_test"
export TEST_MANAGEMENT_DATABASE_URL="postgresql://silica_fixture_management:$management_password@127.0.0.1:$test_port/silica_result_entry_test"
export TEST_DATABASE_MIGRATION_URL="postgresql://silica_fixture_migrator:$migration_password@127.0.0.1:$test_port/silica_result_entry_test"
export SILICA_DISPOSABLE_TEST_DB=1

corepack pnpm db:migrate:test:deploy
if [[ $# -eq 0 ]]; then
  set -- academic-result-workflow academic-result-lifecycle.integration academic-report.integration academic-audit.integration \
    academic-withdrawal.integration academic-rate-limit.integration academic-hardening.integration staff-onboarding.integration \
    report-card.integration student-account.integration report-card-notification.integration billing.integration \
    academic-import.integration bulk-class-subjects.integration academic-operations.integration
fi
corepack pnpm --filter @school-saas/api test:integration "$@"
