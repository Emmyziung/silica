# Authentication production readiness

Keep release evidence in a private deployment record with the environment,
commit or image digest, verification time in UTC, responsible owner, and links
to check results. Keep credentials, recovery material, message bodies, and
raw authentication traffic out of that record.

## Code and database checks

Run the following against the release candidate and disposable local or CI
databases with independent tenant, management, and migration roles.

```sh
pnpm typecheck
pnpm build
pnpm --filter @school-saas/api prisma:validate
pnpm db:migrate:deploy
pnpm db:migrate:status
pnpm db:migrate:test:deploy
PRISMA_DATABASE_TARGET=test pnpm db:migrate:status
pnpm --filter @school-saas/api exec prisma migrate diff --from-migrations prisma/migrations --to-config-datasource --exit-code
pnpm test
pnpm test:integration:api
pnpm security:audit
pnpm security:audit:prod
```

Record migration state, test counts, and dependency audit results. The
database tests exercise unfiltered queries using the tenant and management
accounts and verify forced row security and append-only audit permissions.
Review each production role grant against its purpose and keep migration
credentials confined to the deployment job.
[PostgreSQL row security policies](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)

Start the built API and email worker as separate supervised processes with
`NODE_ENV=production` and secrets injected by the deployment environment.
From the repository root, their entry points are `node apps/api/dist/server.js`
and `node apps/api/dist/workers/email-outbox.js`.

Both processes check live PostgreSQL role membership, grants, and forced row
security during startup. Provision separate logins that inherit the
`silica_tenant_runtime` and `silica_management_runtime` roles, respectively.
Apply migrations before starting either process and record successful startup
with the actual runtime credentials. Use the application’s diagnostic logs and
leave Prisma debug tracing disabled in production.
[PostgreSQL role membership](https://www.postgresql.org/docs/17/role-membership.html)
[Prisma logging configuration](https://docs.prisma.io/docs/orm/v7/prisma-client/observability-and-logging/logging)

Measure Argon2id login latency, memory use, and throughput on the deployment
hardware under expected concurrent sign-ins. Record the selected settings and
the capacity limits before opening registration.

## TLS, proxy, and WebAuthn

- Finalize the public origin, separate registered operator domain, tenant base
  domain, tenant origin template, and separate operator and school WebAuthn RP IDs
  before enrolling production passkeys. Expose `/api/v1/platform` only on the
  operator origin and `/api/v1/public` only on the public origin. Exercise passkey
  registration and sign-in in supported browsers on the deployed platform and
  on two test schools. Record the tested origins and RP ID.
  [WebAuthn specification](https://www.w3.org/TR/webauthn/)
- Use certificates that cover the platform and tenant hosts. Require HTTPS
  at the edge, keep the API listener private, and apply the forwarding policy
  in the README. Verify the secure cookie attributes and HTTP security headers
  through the real edge. Check that each frontend origin also serves its
  document CSP, referrer policy, and HSTS.
  [Express behind proxies](https://expressjs.com/en/guide/behind-proxies/)
- Keep frontend requests same-origin. Exercise the real registration,
  sign-in, activation, and recovery pages. Check that browser navigation,
  access logs, and analytics keep proofs and session credentials private.

## Postmark delivery and webhooks

- Verify the sender domain with Postmark DKIM and a custom Return-Path for SPF
  alignment. Publish the domain's DMARC policy. Use delivered messages from a
  test inbox to verify SPF, DKIM, and DMARC and record the results.
  [Postmark domain verification](https://postmarkapp.com/support/article/how-do-i-verify-a-domain)
- Provision the transactional stream and authentication templates. Verify
  each live template's links and confirm open and click tracking are disabled.
  Exercise the email outbox worker with test accounts and record delivery and
  bounce processing using outbox and provider message IDs.
- Configure the HTTPS webhook on `/api/v1/webhooks/postmark` with dedicated
  Basic Auth credentials and the current Postmark webhook source IPs. Verify
  enabled events in Postmark. Verify the edge and API agree on the client's IP
  and update the allowlists when Postmark changes its published addresses.
  [Postmark webhook setup](https://postmarkapp.com/developer/webhooks/webhooks-overview)
  [Postmark webhook IPs](https://postmarkapp.com/support/article/800-ips-for-firewalls#webhooks)

## Backups, clocks, and monitoring

- Use encrypted, access-controlled backups and retain the matching versions of
  encryption and signing keys in the approved secret store. Restore a backup
  into an isolated environment with outbound email disabled. Record the
  recovered point in time, elapsed restore time, migration state, and checks
  for tenant isolation and key availability. Confirm how sessions and proofs
  will be invalidated before serving restored data, since an older backup may
  bring back access revoked after its recovery point.
  [PostgreSQL restore documentation](https://www.postgresql.org/docs/17/app-pgrestore.html)
- Verify managed time synchronization across the API, email worker, and
  database. Record measured clock offset and test the alert for drift, since
  TOTP, session expiry, and audit timestamps depend on it.
- Centralize access-controlled operational and security logs. Define retention,
  deletion, and incident-search access. Configure and test alerts for unusual
  sign-in failures or rate limiting, tenant-boundary denials, Postmark webhook
  failures, outbox delay and dead letters, audit write failures, and API errors.
  Record the receiving on-call service and a successful test page.
  [OWASP logging and monitoring guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)

## Incident procedure and release approval

Name the incident owner and an alternate, and record where to report an issue.
During an authentication incident, capture request IDs, time ranges, and audit
event IDs. Scope affected accounts and tenants, revoke access, and rotate the
affected provider or application credentials using the approved secret store.
Use the approved platform-administrator recovery procedure in the README when
needed. Record containment, restore/recovery tests, and the decision to resume
service in the incident record. Exercise this procedure before launch.

Commission an independent penetration test of the deployed release candidate.
Include authentication and recovery, MFA and sessions, two-school isolation,
platform administration, the proxy, and the Postmark boundary in its scope.
Record the assessment and remediation evidence, obtain retest results, and
require zero unresolved critical or high findings. Complete Module 8 after all
deployed controls and the independent test have verified evidence.
