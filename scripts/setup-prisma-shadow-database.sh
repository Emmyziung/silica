#!/usr/bin/env bash

set -euo pipefail

readonly PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly MIGRATION_ENVIRONMENT_FILE="${PROJECT_ROOT}/apps/api/.env.migration"
readonly POSTGRES_BIN="${POSTGRES_BIN:-/Library/PostgreSQL/17/bin}"
readonly PSQL="${POSTGRES_BIN}/psql"
readonly PG_ISREADY="${POSTGRES_BIN}/pg_isready"
readonly POSTGRES_HOST="127.0.0.1"
readonly POSTGRES_PORT="5432"

umask 077

readonly TEMP_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/silica-shadow.XXXXXX")"
trap 'rm -rf "${TEMP_DIRECTORY}"' EXIT
readonly SETUP_SQL="${TEMP_DIRECTORY}/setup.sql"

if [[ ! -x "${PSQL}" || ! -x "${PG_ISREADY}" ]]; then
  echo "PostgreSQL 17 command-line tools were not found in ${POSTGRES_BIN}." >&2
  exit 1
fi

if [[ ! -f "${MIGRATION_ENVIRONMENT_FILE}" ]]; then
  echo "Run ./scripts/setup-local-postgres.sh first." >&2
  exit 1
fi

if ! "${PG_ISREADY}" -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" >/dev/null; then
  echo "PostgreSQL is not accepting local connections." >&2
  exit 1
fi

SHADOW_DATABASE_URL="$(
  awk -F= '
    $1 == "SHADOW_DATABASE_URL" {
      sub(/^[^=]*=/, "")
      print
      exit
    }
  ' "${MIGRATION_ENVIRONMENT_FILE}"
)"
readonly SHADOW_DATABASE_URL

if [[ -z "${SHADOW_DATABASE_URL}" ]]; then
  echo "SHADOW_DATABASE_URL is missing from ${MIGRATION_ENVIRONMENT_FILE}." >&2
  exit 1
fi

echo "Enter the PostgreSQL administrator password when prompted."
cat >"${SETUP_SQL}" <<'SQL'
\set ON_ERROR_STOP on

SELECT 'CREATE DATABASE silica_shadow OWNER silica_dev_migrator'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'silica_shadow')
\gexec

ALTER DATABASE silica_shadow OWNER TO silica_dev_migrator;
REVOKE CONNECT, TEMPORARY ON DATABASE silica_shadow FROM PUBLIC;
GRANT CONNECT ON DATABASE silica_shadow TO silica_dev_migrator;
SQL

"${PSQL}" \
  -h "${POSTGRES_HOST}" \
  -p "${POSTGRES_PORT}" \
  -U postgres \
  -d postgres \
  -v ON_ERROR_STOP=1 \
  -f "${SETUP_SQL}"

"${PSQL}" "${SHADOW_DATABASE_URL}" \
  -v ON_ERROR_STOP=1 \
  -c "REVOKE CREATE ON SCHEMA public FROM PUBLIC;" \
  -Atqc "SELECT current_database(), current_user;"

echo "Prisma shadow database setup completed."
