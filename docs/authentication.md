# Silica authentication

This is the developer guide for backend Module 2, Authentication and
Authorization. It explains the eight authentication submodules, how a user
gets access, and where to find the implementation and its tests. The
[authentication plan](../school-saas-authentication-plan.md) defines the
requirements and release gates.

## How requests reach authentication

| Request scope | API prefix | Identity |
| --- | --- | --- |
| Public onboarding | `/api/v1/public` | School registration, email verification, and verification resend |
| Platform | `/api/v1/platform` | Platform administrator accounts and platform actions |
| School | `/api/v1` on the school's hostname | Users, sessions, and actions belonging to that school |

Express mounts public and platform routes before tenant resolution. For
school routes, the API resolves the hostname to an active school before
checking the session and permissions. Routes and controllers handle HTTP.
Services implement authentication rules, and repositories perform database
work in the appropriate scope.
[API route composition](../apps/api/src/app.ts) ·
[Tenant resolver](../apps/api/src/middleware/resolve-tenant.ts)

## 1. Identity and tenant isolation

A **tenant** is a school. `SCHOOL_ADMIN`, `TEACHER`, and `STUDENT` accounts
belong to one school. `PLATFORM_ADMIN` accounts have a separate identity scope
with no school ID. Every account has an email. Students also have a username
that is unique within their school. PostgreSQL enforces identity and scope
constraints even if an application caller submits an invalid combination.

The tenant database client sets the school's ID for the current transaction.
PostgreSQL row-level security uses that ID to filter authentication rows. An
unfiltered tenant query sees its own school's rows, and a tenant connection
without a school context sees no scoped rows. The separate management role
has explicit access for cross-school tasks such as onboarding and platform
administration. It has different credentials and restricted grants.
[Database schema](../apps/api/prisma/schema.prisma) ·
[Tenant transaction](../apps/api/src/infrastructure/database/tenant-transaction.ts) ·
[Isolation tests](../apps/api/src/infrastructure/database/tenant-isolation.integration.test.ts)

## 2. Passwords and one-time proofs

Passwords are accepted at 15–128 characters and stored as Argon2id hashes.
Password screening looks up a hash prefix and compares the result locally.
Login performs comparable password-hash work for an unknown account and
upgrades an outdated hash after successful verification.

A **flow** records an unfinished action such as login, enrollment, or
recovery. A **challenge** is a particular proof required to finish that action.
Proofs are bound to the flow, account, tenant, purpose, and target. PostgreSQL
stores token digests and uses versioned keyed digests for short ownership
codes. The flow and challenge code checks expiry, limits attempts, and
consumes successful proofs transactionally.

| Flow | Lifetime |
| --- | --- |
| School verification or account activation | 24 hours |
| Login MFA, MFA enrollment, or step-up | 5 minutes |
| Password recovery or platform bootstrap | 15 minutes |
| Email change | 10 minutes |

[Password service](../apps/api/src/modules/auth/password/password.service.ts) ·
[Flow lifetimes](../apps/api/src/modules/auth/flows/authentication-flow.constants.ts) ·
[Challenge service](../apps/api/src/modules/auth/challenges/authentication-challenge.service.ts) ·
[Challenge persistence tests](../apps/api/src/modules/auth/challenges/authentication-challenge.repository.integration.test.ts)

## 3. School registration, approval, and invitations

1. The initial administrator submits the school and account details. The
   pending school, administrator, and outgoing verification email are saved
   together.
2. The verification link moves the school from `PENDING_EMAIL_VERIFICATION`
   to `PENDING_PLATFORM_APPROVAL`. A resend replaces the old proof.
3. A platform administrator with recent passkey verification approves the
   school, making it `ACTIVE`.
4. The initial school administrator signs in and enrolls a passkey or TOTP
   before receiving a full session. They can then invite school users. Each
   invitee chooses their own password through a single-use activation link.

Public registration starts at `POST /api/v1/public/schools/register`. Platform
approval is `POST /api/v1/platform/schools/:schoolId/approve`. School invitations
start at `POST /api/v1/users` on the school's hostname.
[Registration routes](../apps/api/src/modules/registration/registration.routes.ts) ·
[Approval routes](../apps/api/src/modules/school-approvals/school-approval.routes.ts) ·
[Tenant-user routes](../apps/api/src/modules/tenant-users/tenant-user.routes.ts) ·
[Registration tests](../apps/api/src/modules/registration/registration.integration.test.ts) ·
[Invitation tests](../apps/api/src/modules/tenant-users/tenant-user.integration.test.ts)

PostgreSQL holds an encrypted email outbox. The API commits an email job with
the change that created it. A separate worker delivers the message through
Postmark, retries temporary failures with backoff, and moves failed jobs to a
dead-letter state when delivery is exhausted or permanently rejected. A
global hourly send cap limits cost. Links use configured origins and keep
proofs in the URL fragment. Open and click tracking are disabled. Postmark
metadata carries the outbox ID and message kind. Incoming webhook events use
HTTPS in production, Basic Auth, a source IP allowlist, and duplicate-event
handling. [Email worker](../apps/api/src/modules/email/email-outbox.worker.ts) ·
[Outbox tests](../apps/api/src/modules/email/email-outbox.repository.integration.test.ts) ·
[Webhook routes](../apps/api/src/modules/email/postmark-webhook.routes.ts)

## 4. Login, sessions, and browser requests

Teachers sign in with their email and students with their school username.
For either, a successful password login creates a full session. An
administrator's password login returns a short-lived pre-authentication flow
for MFA or enrollment. MFA completion establishes the administrator session.
[Login routes](../apps/api/src/modules/auth/login/login.routes.ts) ·
[Login tests](../apps/api/src/modules/auth/login/login.integration.test.ts)

The browser gets a random opaque session token in a cookie. PostgreSQL holds
its SHA-256 digest and the account, school, role, expiry, and verification
timestamps. The production `__Host-silica.sid` cookie is host-only, `Secure`,
`HttpOnly`, and `SameSite=Lax`. Administrators have a 30-minute idle limit and
an 8-hour absolute limit. Teachers and students have a 60-minute idle limit
and a 12-hour absolute limit. The system caps active sessions at five per
account, revokes the oldest as needed, and supports listing, revoking, and
logging out of the account's own sessions.
[Session routes](../apps/api/src/modules/auth/sessions/session.routes.ts) ·
[Session lifecycle tests](../apps/api/src/modules/auth/sessions/session-lifecycle.integration.test.ts) ·
[Session ownership tests](../apps/api/src/modules/auth/sessions/session-ownership.integration.test.ts)

Browser writes use a signed CSRF token in both a cookie and the `x-csrf-token`
header. The API also checks the configured `Origin` and `Sec-Fetch-Site:
same-origin`. Use `GET /auth/csrf-token` before login or
`GET /auth/session/csrf-token` for a signed-in session, with the appropriate
API prefix. Public registration uses `GET /api/v1/public/csrf-token`. When a
response establishes or rotates a session and returns a new CSRF token, use
that new token for subsequent requests.
[CSRF middleware](../apps/api/src/modules/auth/csrf/csrf.middleware.ts) ·
[HTTP session-flow test](../apps/api/src/modules/auth/authentication-http.integration.test.ts)

## 5. Passkeys, TOTP, and step-up

Platform administrators enroll two passkeys. School administrators enroll a
passkey or an authenticator app using TOTP. WebAuthn ceremonies verify the
configured origin and relying party ID, require user verification, and use
short-lived challenges. The server stores passkey public keys and metadata.
The authenticator holds the private key. TOTP uses six-digit, 30-second codes
compatible with Google Authenticator. The API encrypts TOTP secrets at rest
and rejects reuse of the same time step.

Create the first platform administrator with `pnpm admin:create` in a private
interactive terminal. Use the one-time bootstrap token to enroll the two
passkeys, then sign in. [Bootstrap CLI](../apps/api/src/cli/create-platform-admin.ts)

The system issues ten single-use recovery codes and stores keyed digests.
**Step-up** means proving the password and an applicable factor again to
perform a sensitive action. The recent-authentication window is ten minutes.
School approval requires a recent passkey. Factor management and administrator
actions use the verification rules for their operation.
[MFA and step-up routes](../apps/api/src/modules/auth/mfa/mfa.routes.ts) ·
[Passkey ceremony tests](../apps/api/src/modules/auth/passkeys/passkey-ceremonies.integration.test.ts) ·
[TOTP repository tests](../apps/api/src/modules/auth/totp/totp.repository.integration.test.ts) ·
[Factor management tests](../apps/api/src/modules/auth/factors/factor-management.integration.test.ts)

## 6. Account recovery and credential changes

| Action | Required proof and outcome |
| --- | --- |
| Request a password reset | A rate-limited request returns the same accepted response for an existing or unknown account. School requests search only that school. |
| Reset a teacher or student password | A valid, unused email recovery proof allows a reset. Existing sessions and outstanding proofs are revoked. |
| Reset an administrator password | The email proof must be accompanied by a passkey or a recovery code. School administrators can also use enrolled TOTP. A successful reset revokes existing sessions and outstanding proofs. |
| Recover a platform administrator who lost every factor | An authorized operator uses the audited `pnpm admin:recover` command. It resets the password, revokes prior sessions, proofs, passkeys, and recovery codes, and issues a one-time token to enroll two new passkeys. |
| Change a password while signed in | Verify the current password and require recent MFA for administrators. Rotate the current session, revoke the other sessions, and invalidate outstanding authentication proofs. |
| Change an email while signed in | Verify the password, then confirm ownership of the new address from the initiating session. Administrators also need recent MFA. Queue a notice to the old address, revoke sessions and proofs, and require a new sign-in. |

[Recovery routes](../apps/api/src/modules/auth/recovery/recovery-request.routes.ts) ·
[Administrator recovery tests](../apps/api/src/modules/auth/recovery/administrator-recovery.integration.test.ts) ·
[Credential change routes](../apps/api/src/modules/auth/credentials/credential.routes.ts) ·
[Email change tests](../apps/api/src/modules/auth/credentials/email-change.integration.test.ts) ·
[Operator recovery procedure](../README.md#recover-a-platform-administrator-who-has-lost-every-factor)

## 7. Permissions, rate limits, and audit events

Protected actions check the account's status, role, tenant, and access to the
specific resource. The API derives the tenant from the resolved school and
session. School administrators manage users in their own school. Creating or
promoting a school administrator requires recent MFA. A school must retain
at least one active administrator. Role changes and user suspensions revoke
the affected account's sessions and proofs. School suspension revokes access
across that school.
[Tenant-user access tests](../apps/api/src/modules/tenant-users/tenant-user-access.integration.test.ts) ·
[School suspension routes](../apps/api/src/modules/schools/school-suspension.routes.ts)

| Operation | Initial limit |
| --- | --- |
| Login | 30 attempts per IP and 5 per account per 15 minutes |
| Recovery | 20 attempts per IP and 3 per account per hour |
| Public registration and verification resend | 3 requests per IP per hour and 10 per day, shared between the two actions |
| MFA verification | 5 failed attempts per flow, shared across factors |
| Replacement verification, invitation, and enrollment proofs | A one-minute cooldown between replacements |

PostgreSQL stores rate-limit buckets with keyed identifiers and applies
temporary delays. Append-only audit events record security-relevant changes
and denials. Repeated tenant-boundary and webhook denials are sampled.
[Rate-limit policies](../apps/api/src/modules/auth/rate-limits/rate-limit.policies.ts) ·
[Rate-limit tests](../apps/api/src/modules/auth/rate-limits/rate-limit.integration.test.ts) ·
[MFA attempt tests](../apps/api/src/modules/auth/mfa/mfa-throttling.integration.test.ts) ·
[Boundary audit tests](../apps/api/src/modules/auth/security-audit/boundary-audit.integration.test.ts)

## 8. HTTP hardening and release status

The production API requires HTTPS and trusts forwarding headers only from
configured proxy IPs. It sends host-scoped HSTS, a restrictive Content
Security Policy, `nosniff`, a no-referrer policy, and `Cache-Control: no-store`
for API responses. The browser and API use the same origin, with credentialed
CORS disabled. Operational logs use request IDs, route templates, and
allowlisted error details. Production startup checks the PostgreSQL runtime
roles and forced row-level security before serving API requests or processing
email. [HTTP security tests](../apps/api/src/http-security.test.ts) ·
[Logging tests](../apps/api/src/middleware/request-logger.test.ts) ·
[Database role tests](../apps/api/src/infrastructure/database/database.integration.test.ts)

The backend is ready to build on in development. Local verification covered
the build, type checks, development and test migrations, unit and HTTP tests,
PostgreSQL integration tests, and dependency audits. Module 8's release gate
stays open for real staging checks, including TLS, browser passkeys and
Postmark, and for the production restore, monitoring, and independent
security assessment. [Production readiness runbook](../AUTH_PRODUCTION_READINESS.md)

## Local verification

The [README](../README.md#set-up-the-local-database) covers the local
PostgreSQL setup. Run these commands from the repository root.

```sh
pnpm typecheck
pnpm build
pnpm test
pnpm db:migrate:test:deploy
pnpm test:integration:api
```

To work on one flow, pass its test file to `pnpm test:api` for unit or HTTP
tests, or `pnpm test:integration:api` for tests that use PostgreSQL. Test
paths are relative to `apps/api`.
