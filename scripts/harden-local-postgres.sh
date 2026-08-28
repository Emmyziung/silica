#!/usr/bin/env bash

set -euo pipefail

readonly PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly MIGRATION_ENVIRONMENT_FILE="${PROJECT_ROOT}/apps/api/.env.migration"
readonly POSTGRES_BIN="${POSTGRES_BIN:-/Library/PostgreSQL/17/bin}"
readonly PSQL="${POSTGRES_BIN}/psql"
readonly PG_ISREADY="${POSTGRES_BIN}/pg_isready"
readonly POSTGRES_HOST="127.0.0.1"
readonly POSTGRES_PORT="5432"

if [[ ! -x "${PSQL}" || ! -x "${PG_ISREADY}" ]]; then
  echo "PostgreSQL 17 command-line tools were not found in ${POSTGRES_BIN}." >&2
  exit 1
fi

if [[ ! -f "${MIGRATION_ENVIRONMENT_FILE}" ]]; then
  echo "The local migration environment file is missing." >&2
  exit 1
fi

if ! "${PG_ISREADY}" -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" >/dev/null; then
  echo "PostgreSQL is not accepting connections on ${POSTGRES_HOST}:${POSTGRES_PORT}." >&2
  exit 1
fi

echo "Enter the PostgreSQL administrator password when prompted."
"${PSQL}" \
  -h "${POSTGRES_HOST}" \
  -p "${POSTGRES_PORT}" \
  -U postgres \
  -d postgres \
  -v ON_ERROR_STOP=1 \
  -c "ALTER SYSTEM SET listen_addresses TO 'localhost';" \
  -c "ALTER SYSTEM SET password_encryption TO 'scram-sha-256';" \
  -c "SELECT CASE WHEN count(*) = 0 THEN 'No weak client-authentication rules detected.' ELSE format('WARNING: %s weak client-authentication rule(s) require review.', count(*)) END AS authentication_review FROM pg_hba_file_rules WHERE error IS NULL AND auth_method IN ('trust', 'password', 'md5');"

echo "Enter your macOS administrator password to restart PostgreSQL."
sudo launchctl kickstart -k system/postgresql-17

for _attempt in {1..30}; do
  if "${PG_ISREADY}" -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" >/dev/null; then
    break
  fi

  sleep 1
done

if ! "${PG_ISREADY}" -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" >/dev/null; then
  echo "PostgreSQL did not become ready after the restart." >&2
  exit 1
fi

DATABASE_MIGRATION_URL="$(
  awk -F= '
    $1 == "DATABASE_MIGRATION_URL" {
      sub(/^[^=]*=/, "")
      print
      exit
    }
  ' "${MIGRATION_ENVIRONMENT_FILE}"
)"
readonly DATABASE_MIGRATION_URL

if [[ -z "${DATABASE_MIGRATION_URL}" ]]; then
  echo "DATABASE_MIGRATION_URL is missing from ${MIGRATION_ENVIRONMENT_FILE}." >&2
  exit 1
fi

readonly EFFECTIVE_SETTINGS="$(
  "${PSQL}" "${DATABASE_MIGRATION_URL}" \
    -v ON_ERROR_STOP=1 \
    -Atqc "SELECT current_setting('listen_addresses'), current_setting('password_encryption'), current_setting('ssl');"
)"

if [[ "${EFFECTIVE_SETTINGS}" != "localhost|scram-sha-256|off" ]]; then
  echo "Unexpected PostgreSQL settings after restart: ${EFFECTIVE_SETTINGS}" >&2
  exit 1
fi

echo "PostgreSQL local hardening completed and verified."
echo "Network access is limited to localhost and new passwords use SCRAM-SHA-256."
