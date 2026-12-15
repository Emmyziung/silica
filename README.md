# School SaaS

Multi-tenant school results SaaS organized as a pnpm monorepo.

## Workspace

```text
apps/
├── api/    # Express backend
└── web/    # Next.js landing page, staff portal, and parent portal
```

Additional applications and shared packages will be added only when the implementation requires them.

## Prerequisites

- Node.js 22.23.2 (the project version is pinned in `.nvmrc`)
- Corepack
- PostgreSQL 17

## Install dependencies

```sh
nvm use
corepack enable
pnpm install
```

## Set up the local database

With PostgreSQL 17 running locally, execute:

```sh
./scripts/setup-local-postgres.sh
```

Enter the PostgreSQL administrator password created during installation when
prompted. The script creates separate development and test databases, restricted
tenant and management runtime roles, migration roles, and ignored environment
files. It is safe to run again when local credentials need to be rotated. Rerun
it after a database-security change introduces a provisioned role; it updates
the same two ignored environment files.

Migrations grant table access to the tenant and management roles. Apply all
migrations before starting the API on a freshly provisioned database.

Then restrict the local PostgreSQL server to loopback connections:

```sh
./scripts/harden-local-postgres.sh
```

This command asks for the PostgreSQL administrator password, then the macOS
administrator password needed to restart the PostgreSQL service.

Prisma development migrations use a separate shadow database. Set it up once:

```sh
./scripts/setup-prisma-shadow-database.sh
```

This asks only for the local PostgreSQL administrator password. The API never
uses that administrator account.

## Database credentials

Local secrets are ignored by Git and separated by purpose:

- `apps/api/.env` contains the restricted development/test tenant and management
  runtime connections. Tenant connections are subject to PostgreSQL RLS;
  management connections are reserved for public onboarding and explicitly
  authorized platform operations.
- `apps/api/.env.migration` contains development/test migration credentials and
  the shadow-database connection.

The single `apps/api/.env.example` documents every required variable without
containing real passwords. Runtime code loads only `.env`; Prisma migration
commands load the separate `.env.migration` file.

The first platform administrator is created through a masked interactive
command, never public registration or command-line password arguments:

```sh
pnpm admin:create
```

Its one-time bootstrap token expires after 15 minutes, so begin passkey
enrollment immediately after running it.

### Recover a platform administrator who has lost every factor

An authorized operator must verify the administrator’s identity through the
organization’s incident process and record the approval before using recovery.
Verify the target environment and run the command from a private interactive
terminal with access to that environment’s management database.

```sh
pnpm admin:recover
```

In a deployed build, run `node apps/api/dist/cli/recover-platform-admin.js`
with the approved runtime configuration. Enter the account email, incident
reference, and new password when prompted. The command revokes previous
sessions, outstanding authentication proofs, passkeys, and recovery codes in
one transaction and records the operator and incident reference in the audit
log.

Keep the enrollment token and password out of tickets, chat, and terminal
recordings. Use the token in the platform passkey enrollment flow within 15
minutes. After enrolling two new passkeys, store the new recovery codes and
sign in with the new password and one of the passkeys.

### Email change integration

The signed-in email-change routes are `POST /auth/email/change/request` and
`POST /auth/email/change/confirm` under the tenant or platform API prefix.
The request takes `currentPassword` and `newEmail`. The same signed-in browser
uses its CSRF proof to confirm with `newEmail`, `flowId`, `flowToken`,
`challengeId`, and `code`. The client should read the proof from the
`/verify-email-change` link fragment and prompt for the new address. A successful
confirmation clears the cookies and returns `SIGN_IN_REQUIRED`.

In Postmark, `email-change-new` uses `confirmationUrl` and
`email-change-current` uses `changedAt` and `securityUrl`. The old-address
notice is queued with the account update, and the new-address link expires in
ten minutes. Administrator requests also require recent MFA at confirmation.

### Verification and invitation resends

`POST /api/v1/public/schools/resend-verification` takes `schoolSlug` and `email`
plus public CSRF proof. It returns a generic `202` and shares the public
registration IP limits.

School administrators can send `{}` and session-bound CSRF proof to
`POST /api/v1/users/:userId/resend-activation` for pending invitations in their
school. Resending an administrator invitation requires recent MFA. Both resend
paths wait at least one minute between replacements and invalidate the
previous link when they queue a new one.

### Role changes and suspension

School administrators with recent MFA can call `PATCH /api/v1/users/:userId/role`
in their school. The body contains `role` and, for `STUDENT`, a `username`.
An active user promoted to `SCHOOL_ADMIN` must enroll MFA before signing in as
an administrator. A school must retain at least one active administrator.

The suspension endpoints are `POST /api/v1/users/:userId/suspend` for school
administrators and `POST /api/v1/platform/schools/:schoolId/suspend` for platform
administrators. Send an empty JSON object and a session-bound CSRF proof.
School suspension applies to active schools and revokes all sessions and
outstanding authentication proofs for that school.

### Authentication abuse monitoring

Public registration starts with PostgreSQL limits of three requests per IP
each hour and ten per day. Public verification resends share those quotas.
Distributed clients can still reach the endpoint from multiple IPs. Monitor
registration volume, quota exhaustion, and outbox depth during rollout.

The security audit records the first exhausted registration bucket per window.
Use this query from the authorized monitoring connection to review the last day
without reading source IP digests.

```sql
SELECT date_trunc('hour', created_at) AS observed_hour,
       metadata ->> 'policy' AS policy,
       count(*) AS exhausted_buckets
FROM security_events
WHERE event_type = 'authentication.rate_limited'
  AND metadata ->> 'policy' IN ('auth.registration.ip.hour', 'auth.registration.ip.day')
  AND created_at >= CURRENT_TIMESTAMP - INTERVAL '1 day'
GROUP BY 1, 2
ORDER BY 1 DESC;
```

Tenant-boundary and Postmark denials record a fixed reason and a keyed IP
digest. Repeated denials for the same reason, scope, source, and authenticated
actor are sampled once per minute. Audit-store outages preserve the HTTP denial.

### Production HTTP boundary

Run the API on a private listener reachable only by the authorized reverse
proxies. Set `TRUSTED_PROXY_IPS` to the exact IPv4 and IPv6 addresses for the
proxies permitted to supply forwarding headers. The public edge must replace
client-supplied `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto`
with values derived from the connection. Each additional trusted hop can append
its prior peer to the sanitized client address chain and preserve the public
host and protocol. Express uses the nearest untrusted address as the client.
[Express proxy configuration](https://expressjs.com/en/guide/behind-proxies/)

The API requires HTTPS in production, sends host-scoped HSTS on HTTPS responses,
and allows the internal `/health` probe over HTTP. Staff and parent browsers
use the school’s Next.js origin. Next.js calls the private Express origin and
preserves the validated school hostname, client IP, and HTTPS status. The API
sends `Cache-Control: no-store` and a restrictive CSP on its JSON service. The
edge must also serve the browser security policy for frontend documents.
[Portal configuration](docs/staff-demo.md#connecting-the-screens)
[OWASP HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)

Production generates a fresh `x-request-id` for each request. Operational
logs use the matched route template and include diagnostic error types and
codes. Use the returned request ID to correlate a client-visible error with
its server log entry. [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)

## Authentication implementation authority

The production authentication design and module gates are recorded in
`school-saas-authentication-plan.md`. Authentication work must also satisfy the
cross-cutting requirements in `school-saas-security-standard.md`.

Use the [production authentication runbook](AUTH_PRODUCTION_READINESS.md) to
verify the deployment and record the evidence required for launch.

For continuation on a new laptop or in a fresh Codex conversation, start with
`CODEX_CONTINUATION_GUIDE.md`. It records the current verified state, locked
decisions, setup sequence, and ordered next actions without containing secrets.

Current product status is in `docs/project-status.md`. Remaining implementation
work follows `school-saas-product-execution-plan.md`.

## Prisma and migrations

Prisma Client is generated during every build. Useful commands from the project
root are:

```sh
pnpm --filter @school-saas/api prisma:validate
pnpm --filter @school-saas/api prisma:generate
pnpm db:migrate:dev --name descriptive_migration_name
pnpm db:migrate:deploy
```

`db:migrate:dev` is for creating migrations locally. `db:migrate:deploy` applies
already committed migrations without changing them. The first migration creates
the `School/Tenant` model. Apply committed migrations to the local test database
with:

```sh
pnpm db:migrate:test:deploy
```

## Tenant resolution

The school is the tenant. Tenant-aware API routes resolve an active school before
the controller runs and attach an immutable tenant context to the request.

During local development only, send the school's canonical slug using the
`x-school-slug` header:

```sh
curl -H 'x-school-slug: greenfield' http://127.0.0.1:3000/api/v1/tenant
```

The development header is disabled outside development. Request bodies, query
parameters, and route parameters are not accepted as tenant authorization.

## Run the API

```sh
pnpm dev:api
```

The database setup command creates the required local environment file. The API
validates it at startup and listens on port `3000` by default. Verify it at
`GET /health`.

## Run the web app

```sh
pnpm --filter @school-saas/web dev
```

Open `http://127.0.0.1:3001` for the landing page. Staff and parent school
portals use school hostnames such as `http://silica-staff-demo.localhost:3001`
and require the API and PostgreSQL.

### School registration and operator portal

Use `/register-school` on the public landing page. The operator portal runs at
`https://silica-ops.test:3443/platform`. Map `silica-ops.test` to `127.0.0.1`
in your local hosts file and use a trusted local TLS certificate for that name.
The certificate and its private key belong outside the repository.

Run migrations and start the loopback API with the same browser origins used by
the web app. These settings can also go in the existing local environment file.

```sh
pnpm db:migrate:dev
HOST=127.0.0.1 TRUSTED_PROXY_IPS=127.0.0.1 \
  PUBLIC_APP_ORIGIN=http://127.0.0.1:3001 \
  PLATFORM_APP_ORIGIN=https://silica-ops.test:3443 \
  PLATFORM_WEBAUTHN_RP_ID=silica-ops.test WEBAUTHN_RP_ID=localhost \
  TENANT_APP_ORIGIN_TEMPLATE='http://{schoolSlug}.localhost:3001' pnpm dev:api:watch
```

Run the ordinary web command above for the public and school ports. In a
separate terminal, start the operator listener with its own Next build directory.
Use the paths to your local certificate, key, and trusted certificate authority.
Next uses the trusted authority for server-side redirects to the operator origin.

```sh
NODE_EXTRA_CA_CERTS=/path/to/local-ca.pem SILICA_NEXT_DIST_DIR=.next-e2e/operator \
  pnpm --filter @school-saas/web exec next dev \
  --webpack --hostname 127.0.0.1 --port 3443 --experimental-https \
  --experimental-https-cert /path/to/silica-ops.test.pem \
  --experimental-https-key /path/to/silica-ops.test-key.pem
```

Open `/platform/enroll` on the operator host with the bootstrap token from
`pnpm admin:create` (or `node apps/api/dist/cli/create-platform-admin.js` after
building the API). Register two passkeys and save the recovery codes before
using `/platform/sign-in`. Keep `WEBAUTHN_RP_ID` at the value used by existing
school credentials when configuring a deployed installation.

Run the email worker with a configured test sender to receive registration and
decision emails. The Postmark template aliases for the new messages are
`school-application-approved` (`schoolName`, `signInUrl`),
`school-application-rejected` (`schoolName`, `reason`, optional `reopenUrl`),
and `school-reopening-decision` (`schoolName`, `reopened`). Render applicant-facing
reasons as escaped text and show the review button only when `reopenUrl` exists.

### Bulk imports and school operations

Apply the database migrations, then run the import worker from the repository root.

```sh
pnpm worker:imports
```

Assigned subject teachers can download a marks template from a subject roster and review its rows before saving valid drafts. School administrators can download and import a roster from **Students**. The browser reads the spreadsheet and sends extracted rows to the API. Confirmed imports appear in **Import jobs** with progress, row errors, retry, and cancellation.

Silica frees each row’s input after processing and clears outstanding inputs when the job is cancelled or expires. Failed jobs can retry for 24 hours. **Operations** links administrators to setup, missing credit allocations, pending reviews, and corrections. **Classes** supports adding selected subjects to several classes after preview. Class CSV exports stream on request, and individual family PDFs render from the official report version.

### Billing and Paystack

Run migrations before using Billing. For local checkout, set
`PAYSTACK_SECRET_KEY` to your Paystack test key in the existing untracked
`apps/api/.env`. Use a development database containing only test school data.
The first purchase binds the database to its payment mode so simulated payments
and live collections cannot share a ledger.

Start the API and web app as above, then start the billing worker in another terminal.
Restart the API if it was already running when you added the key.

```sh
nvm use
pnpm db:migrate:deploy
pnpm worker:billing
```

Sign in as a school admin and open **Manage credits → Buy credits and view
billing**. A credit costs ₦900. After checkout, **Check payment** can verify the
purchase immediately. The worker also reconciles pending references without a
browser session. The resulting credits go into the school balance. Allocate
them to students in the active term from **Manage credits**.

Paystack requires a public HTTPS endpoint to deliver test webhooks. Expose only
`POST /api/v1/webhooks/paystack` through an HTTPS forwarding service and
register that URL in the Paystack test dashboard. If you configure Paystack
webhook signing secrets, set `PAYSTACK_WEBHOOK_SECRETS` to the active secret and
any overlapping secret, separated by commas. Use the signed-event integration
test to exercise this endpoint without exposing a local port.

The operator portal has **Billing reconciliation** for payment status, recovery,
and manual refund review. Use that screen to recover a verified payment before
making a separate grant. Hold an undelivered payment for refund review only
after deciding its credits cannot be delivered. Issue any approved exception in
Paystack's dashboard. Silica records provider reports and preserves existing
allocations and results. A missing provider event can be resent from Paystack.

For live deployment, use a separate production database and verified live key.
Set `BILLING_SELLER_NAME`, `BILLING_SELLER_ADDRESS`, and the approved
`BILLING_TAX_RATE_BPS` in basis points. Enter zero explicitly when that is the
confirmed rate. Set `BILLING_SELLER_TAX_ID` when collecting tax. The ₦900
amount includes any configured tax. Supervise the
compiled worker at `node apps/api/dist/workers/billing.js`. Set
`PAYSTACK_CHECKOUT_PAUSED=true` to pause new purchases while the worker
continues checking existing payments. The operator page shows Silica's verified
collections, and the Paystack dashboard shows the account's actual usage of its
₦8 million Starter collection cap. Set `PAYSTACK_STARTER_ACCOUNT=false`
after upgrading the account in Paystack.

## Run the browser workflow

```sh
corepack pnpm test:e2e
```

This guarded command resets only the local `silica_test` database, reapplies
migrations, seeds synthetic schools and users, and runs the staff-to-parent
workflow on isolated ports. See `docs/testing/e2e-acceptance-report.md`.

## API response convention

Successful responses use a `data` envelope:

```json
{
  "data": {}
}
```

Error responses use one safe, traceable envelope:

```json
{
  "error": {
    "code": "ROUTE_NOT_FOUND",
    "message": "The requested route was not found.",
    "requestId": "request-id"
  }
}
```

## Validate the workspace

```sh
nvm use
pnpm verify:backend
```

Run this from the repository root with your local PostgreSQL server running.
It checks migration state, builds the API, runs the test suites, and audits the
dependencies. [Backend hardening guide](docs/backend-hardening.md)
