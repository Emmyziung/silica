#!/usr/bin/env bash

set -euo pipefail

readonly PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly API_DIRECTORY="${PROJECT_ROOT}/apps/api"
readonly POSTGRES_BIN="${POSTGRES_BIN:-/Library/PostgreSQL/17/bin}"
readonly PSQL="${POSTGRES_BIN}/psql"
readonly PG_ISREADY="${POSTGRES_BIN}/pg_isready"
readonly POSTGRES_HOST="127.0.0.1"
readonly POSTGRES_PORT="5432"

if [[ ! -x "${PSQL}" || ! -x "${PG_ISREADY}" ]]; then
  echo "PostgreSQL 17 command-line tools were not found in ${POSTGRES_BIN}." >&2
  exit 1
fi

if ! "${PG_ISREADY}" -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" >/dev/null; then
  echo "PostgreSQL is not accepting connections on ${POSTGRES_HOST}:${POSTGRES_PORT}." >&2
  exit 1
fi

umask 077

readonly TEMP_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/silica-postgres.XXXXXX")"
trap 'rm -rf "${TEMP_DIRECTORY}"' EXIT

readonly DEV_APP_PASSWORD="$(openssl rand -hex 24)"
readonly DEV_MANAGEMENT_PASSWORD="$(openssl rand -hex 24)"
readonly DEV_MIGRATION_PASSWORD="$(openssl rand -hex 24)"
readonly TEST_APP_PASSWORD="$(openssl rand -hex 24)"
readonly TEST_MANAGEMENT_PASSWORD="$(openssl rand -hex 24)"
readonly TEST_MIGRATION_PASSWORD="$(openssl rand -hex 24)"
readonly SETUP_SQL="${TEMP_DIRECTORY}/setup.sql"

cat >"${SETUP_SQL}" <<SQL
\set ON_ERROR_STOP on

DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_tenant_runtime') THEN
    CREATE ROLE silica_tenant_runtime NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_management_runtime') THEN
    CREATE ROLE silica_management_runtime NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_dev_app') THEN
    CREATE ROLE silica_dev_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_dev_management') THEN
    CREATE ROLE silica_dev_management LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_dev_migrator') THEN
    CREATE ROLE silica_dev_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_test_app') THEN
    CREATE ROLE silica_test_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_test_management') THEN
    CREATE ROLE silica_test_management LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'silica_test_migrator') THEN
    CREATE ROLE silica_test_migrator LOGIN;
  END IF;
END
\$\$;

ALTER ROLE silica_tenant_runtime WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_management_runtime WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_dev_app WITH LOGIN PASSWORD '${DEV_APP_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_dev_management WITH LOGIN PASSWORD '${DEV_MANAGEMENT_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_dev_migrator WITH LOGIN PASSWORD '${DEV_MIGRATION_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE silica_test_app WITH LOGIN PASSWORD '${TEST_APP_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_test_management WITH LOGIN PASSWORD '${TEST_MANAGEMENT_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE silica_test_migrator WITH LOGIN PASSWORD '${TEST_MIGRATION_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

GRANT silica_tenant_runtime TO silica_dev_app, silica_test_app;
GRANT silica_management_runtime TO silica_dev_management, silica_test_management;

SELECT 'CREATE DATABASE silica_dev OWNER silica_dev_migrator'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'silica_dev')
\gexec

SELECT 'CREATE DATABASE silica_test OWNER silica_test_migrator'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'silica_test')
\gexec

SELECT 'CREATE DATABASE silica_shadow OWNER silica_dev_migrator'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'silica_shadow')
\gexec

ALTER DATABASE silica_dev OWNER TO silica_dev_migrator;
REVOKE CONNECT, TEMPORARY ON DATABASE silica_dev FROM PUBLIC;
GRANT CONNECT ON DATABASE silica_dev TO silica_dev_app, silica_dev_management, silica_dev_migrator;

ALTER DATABASE silica_test OWNER TO silica_test_migrator;
REVOKE CONNECT, TEMPORARY ON DATABASE silica_test FROM PUBLIC;
GRANT CONNECT ON DATABASE silica_test TO silica_test_app, silica_test_management, silica_test_migrator;

ALTER DATABASE silica_shadow OWNER TO silica_dev_migrator;
REVOKE CONNECT, TEMPORARY ON DATABASE silica_shadow FROM PUBLIC;
GRANT CONNECT ON DATABASE silica_shadow TO silica_dev_migrator;

\connect silica_dev
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM silica_dev_app, silica_dev_management;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM silica_dev_app, silica_dev_management;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_dev_migrator IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM silica_dev_app;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_dev_migrator IN SCHEMA public
  REVOKE USAGE, SELECT, UPDATE ON SEQUENCES FROM silica_dev_app;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_dev_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO silica_tenant_runtime, silica_management_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_dev_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO silica_tenant_runtime, silica_management_runtime;

\connect silica_test
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM silica_test_app, silica_test_management;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM silica_test_app, silica_test_management;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO silica_tenant_runtime, silica_management_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_test_migrator IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM silica_test_app;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_test_migrator IN SCHEMA public
  REVOKE USAGE, SELECT, UPDATE ON SEQUENCES FROM silica_test_app;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_test_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO silica_tenant_runtime, silica_management_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE silica_test_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO silica_tenant_runtime, silica_management_runtime;

\connect silica_shadow
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL

echo "Enter the PostgreSQL password you created during installation when prompted."
"${PSQL}" \
  -h "${POSTGRES_HOST}" \
  -p "${POSTGRES_PORT}" \
  -U postgres \
  -d postgres \
  -f "${SETUP_SQL}"

write_runtime_environment_file() {
  local target_file="$1"
  local database_url="$2"
  local management_database_url="$3"
  local test_database_url="$4"
  local test_management_database_url="$5"
  local filtered_file="${TEMP_DIRECTORY}/$(basename "${target_file}").filtered"

  if [[ -f "${target_file}" ]]; then
    awk '
      !/^(NODE_ENV|DATABASE_URL|MANAGEMENT_DATABASE_URL|TEST_DATABASE_URL|TEST_MANAGEMENT_DATABASE_URL|DATABASE_MIGRATION_URL)=/
    ' "${target_file}" >"${filtered_file}"
  else
    : >"${filtered_file}"
  fi

  {
    printf 'NODE_ENV=development\n'
    printf 'DATABASE_URL=%s\n' "${database_url}"
    printf 'MANAGEMENT_DATABASE_URL=%s\n' "${management_database_url}"
    printf 'TEST_DATABASE_URL=%s\n' "${test_database_url}"
    printf 'TEST_MANAGEMENT_DATABASE_URL=%s\n' "${test_management_database_url}"
  } >>"${filtered_file}"

  mv "${filtered_file}" "${target_file}"
  chmod 600 "${target_file}"
}

write_migration_environment_file() {
  local target_file="$1"
  local migration_database_url="$2"
  local shadow_database_url="$3"
  local test_migration_database_url="$4"

  {
    printf 'DATABASE_MIGRATION_URL=%s\n' "${migration_database_url}"
    printf 'SHADOW_DATABASE_URL=%s\n' "${shadow_database_url}"
    printf 'TEST_DATABASE_MIGRATION_URL=%s\n' "${test_migration_database_url}"
  } >"${target_file}"

  chmod 600 "${target_file}"
}

write_runtime_environment_file \
  "${API_DIRECTORY}/.env" \
  "postgresql://silica_dev_app:${DEV_APP_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_dev" \
  "postgresql://silica_dev_management:${DEV_MANAGEMENT_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_dev" \
  "postgresql://silica_test_app:${TEST_APP_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_test" \
  "postgresql://silica_test_management:${TEST_MANAGEMENT_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_test"

write_migration_environment_file \
  "${API_DIRECTORY}/.env.migration" \
  "postgresql://silica_dev_migrator:${DEV_MIGRATION_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_dev" \
  "postgresql://silica_dev_migrator:${DEV_MIGRATION_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_shadow" \
  "postgresql://silica_test_migrator:${TEST_MIGRATION_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/silica_test"

echo "Local PostgreSQL setup completed."
echo "Development and test credentials were written to two ignored environment files with owner-only permissions."
