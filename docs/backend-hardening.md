# Backend hardening

## Run the local checkpoint

From the repository root, with the existing PostgreSQL server running, use the project's Node version and run the checkpoint.

```sh
nvm use
pnpm verify:backend
```

The command uses the existing `apps/api/.env` and `apps/api/.env.migration`. It checks that the configured database targets are local, validates the Prisma schema, builds the API, and type-checks the workspace. It applies pending migrations to `silica_dev` and `silica_test`, checks both migration states, and compares the development schema against the migration history using `silica_shadow`. It runs the API tests, the integration suite, the academic workflows on a temporary PostgreSQL instance, and the full and production-only package audits. The audits use the package registry.

At the Module 8 checkpoint, all 26 migrations were current with no schema drift. The command passed 177 API tests, 92 integration tests on `silica_test`, and seven academic workflow tests on disposable PostgreSQL. Both dependency audits reported zero known vulnerabilities.

For a focused check while changing academic workflows, run `bash scripts/test-result-entry.sh`. It uses the same PostgreSQL binaries, creates temporary credentials, and removes its database when finished. Set `POSTGRES_BIN` if the script cannot find `initdb`, `pg_ctl`, and `psql`.

## School isolation and data consistency

- Academic reads, writes, list totals, and raw SQL were reviewed for school scope. The API resolves the school and uses the restricted runtime role with a transaction-scoped PostgreSQL row-level security setting. Composite foreign keys and unique indexes preserve school and term boundaries between related records.
- School discovery selects active schools by slug. Platform accounts use their own scope. School approval, suspension, and credit grants require a platform role and target an explicit school. The restricted email worker and webhook use the management connection for cross-school email delivery. They work from the matched outbox record and use its school and user when logging events.
- PostgreSQL checks that new offering rules use published schemes belonging to the school, that a new result has a spent credit for that school, term, and student, and that each publication matches the approved result and is the next official version. The migration adds these checks for future writes. Runtime startup also checks grants on sensitive tables, including column-level access and append-only audit and publication history.
- Credits, scores, result lifecycle changes, transfers, and withdrawals use transactions for linked writes. Tests exercise concurrent credit use, stale revisions, and audit failures. A failed publication audit rolls back the publication, result status, and correction deadline together. The caller can safely retry the same revision after the failure is resolved.

## API behavior

Academic lists default to `page=1` and `pageSize=25` and accept up to 100 items per page. They return `data` and `meta` with `page`, `pageSize`, and `total`. Stable ordering uses a unique tie-breaker. A single database snapshot keeps the rows and filtered total consistent within a request. A page beyond the last one returns an empty `data` array with the same filtered total.

Errors give clients a stable code, safe message, and request ID. Production-mode tests exercise same-origin checks, CORS, secure session cookies, HTTPS behind a trusted proxy, and sanitized logging. Production configuration requires `sslmode=verify-full` in both runtime database URLs and certificate verification enabled in Node.

## Request limits

| Operation | Per person | Shared limit |
| --- | --- | --- |
| Save scores, submit, sign off, approve, publish, or request a correction | 120 per minute | 1,200 per school per minute |
| Read academic audit events | 60 per minute | 600 per school per minute |
| Invite a school user or resend an invitation | 30 per hour | 150 per school per hour |
| Approve or suspend a school, or grant credits | 30 per minute | 120 across the platform per minute |

The API charges authenticated requests after the route's access checks and request validation. PostgreSQL shares counters across API processes and resets each budget at the next fixed window. A `429` response includes `Retry-After` in seconds. If the rate-limit store fails, the API returns `503` before starting the protected operation. The first rejection at each limit records a security event with the policy and actor, and stores the request IP as a keyed digest.

## Before launch

The local checkpoint covers application and database behavior. Use the release checklist once a deployment is ready to verify its TLS, proxy, runtime credentials, monitoring, backup restore, and independent security assessment. [Authentication production readiness](../AUTH_PRODUCTION_READINESS.md)
