# Silica Codex Continuation Guide

## Purpose

This file is the handoff for opening this repository on another laptop or in a
fresh Codex conversation. It records the project constraints, current verified
state, unfinished work, and the required order of execution.

This is a handoff document, not a replacement for the project specifications.
The live repository and the authority documents below remain the source of
truth. A fresh Codex must inspect them and the current worktree before changing
code.

No passwords, tokens, private keys, or usable environment values belong in this
file or in Git.

## First instruction for a fresh Codex

Use this exact working instruction:

> Continue the Silica authentication goal from `CODEX_CONTINUATION_GUIDE.md`.
> Read every authority document named in that guide completely before making
> changes. Inspect the live Git worktree, migrations, package scripts, and test
> state rather than assuming the handoff is current. Preserve all existing work.
> Complete the authentication modules in order, use focused tests during
> development, run the full gates only at module checkpoints, and do not call
> authentication production-ready until every requirement and external
> production control is proven.

## Project and repository

- Product: multi-tenant school results SaaS.
- Repository: `git@github.com:Emmyziung/silica.git`.
- Workspace: pnpm monorepo.
- Current application: `apps/api`, an Express 5 API written in strict
  TypeScript.
- Runtime: Node.js `22.23.2`, pinned by `.nvmrc`.
- Package manager: pnpm through Corepack.
- Database: PostgreSQL 17 installed directly on macOS; Docker is not required.
- ORM and migrations: Prisma.
- Browser authentication: PostgreSQL-backed opaque cookie sessions, not JWTs.
- Timezone for project discussions: `Africa/Lagos`.

## Authority hierarchy—the project bibles

A fresh Codex must read these files completely before implementation:

1. `school-saas-authentication-plan.md` — controlling authority for all
   authentication and authorization behavior and module gates.
2. `school-saas-security-standard.md` — mandatory cross-cutting security and
   OWASP baseline.
3. `school-saas-backend-plan.md` — overall product, architecture, tenancy,
   layering, domain, and code-quality rules.
4. `school-saas-backend-execution-plan.md` — wider backend delivery order after
   authentication.
5. `README.md` — current local setup and commands.
6. This file — current handoff, operational constraints, and next actions.

If this handoff conflicts with an authority document, follow the authority
document. If documentation conflicts with the live implementation, do not hide
the discrepancy: determine whether the code or documentation must be corrected
and prove the result with tests.

## Non-negotiable user instructions

- Keep code separated by responsibility. Do not allow unrelated code or a
  single service file to grow into hundreds or thousands of lines when it can
  be split cleanly.
- Run focused tests while developing. Do not run the entire 100+ test suite
  after every small edit.
- Run the complete unit/API/integration suite at major module checkpoints.
- Commit and push every completed major checkpoint with an accurate commit
  message. Never commit broken or unverified milestone code.
- Preserve user changes and never use destructive Git commands to erase work.
- Do not create more environment files. The only environment files are:
  `apps/api/.env`, `apps/api/.env.migration`, and `apps/api/.env.example`.
- Real environment files and secrets must remain ignored. Only `.env.example`
  is committed.
- Never log or expose passwords, cookies, session tokens, challenge secrets,
  OTPs, TOTP secrets, recovery codes, authorization headers, or complete email
  bodies.
- Make tenant and identity values server-derived. Never trust a body/query/route
  `schoolId` as authorization.
- Keep frontend and API same-origin; credentialed CORS remains disabled.
- Do not weaken a security requirement merely to make a test pass.

## Locked authentication architecture

- PostgreSQL stores sessions, challenges, MFA factors, recovery codes, rate
  limits, security events, and the email outbox. Redis is not required.
- Sessions use a 256-bit opaque cookie token; PostgreSQL stores only its
  SHA-256 digest.
- Production cookie: `__Host-silica.sid; Secure; HttpOnly; SameSite=Lax; Path=/`
  with no `Domain`.
- Unsafe browser requests require signed double-submit CSRF plus strict Origin
  and `Sec-Fetch-Site` validation.
- The school is the tenant. Tenant tables use forced PostgreSQL RLS and a
  restricted tenant runtime role. Public/platform work uses a separate,
  least-privileged management role.
- Platform administrators require at least two passkeys. TOTP and email cannot
  satisfy platform-admin MFA.
- School administrators require at least one passkey or confirmed TOTP.
- Email is never an administrator MFA factor.
- TOTP is standard SHA-1, six digits, 30 seconds, with exactly one adjacent
  time-step of clock skew. No Google API is involved.
- TOTP secrets use versioned AES-256-GCM keys outside PostgreSQL.
- Recovery codes are ten high-entropy, single-use values shown once; PostgreSQL
  stores only tenant/user-bound versioned HMAC digests.
- Factor changes require password reverification and recent MFA. Recent means
  both within ten minutes and MFA not older than the password proof.
- Sensitive administrator actions require step-up. School approval specifically
  requires a recent passkey step-up from a platform administrator.
- Registration is public, but a school becomes usable only after email
  verification, platform approval, and initial school-admin MFA enrollment.
- Postmark is the email provider behind an interface and PostgreSQL outbox.
- No social login, SSO, SMS MFA, impersonation, or CAPTCHA is part of this
  authentication milestone.

## Current implementation progress

The authoritative checklist currently records:

- Module 1 — identity, tenancy, and database enforcement: complete.
- Module 2 — passwords and authentication primitives: complete.
- Module 3 — registration, activation, approval, and email: complete.
- Module 4 — sessions, cookies, CSRF, and request identity: complete.
- Module 5 — passkeys, TOTP, recovery codes, and step-up: complete.
- Module 6 — recovery and security-sensitive changes: complete. Administrator
  reset requires the email proof and an enrolled passkey, a school TOTP code,
  or an unused recovery code. The platform operator CLI is `pnpm admin:recover`.
  Signed-in password changes verify the current password, require recent MFA
  for administrators, rotate the current session, and revoke other sessions
  and outstanding authentication proofs. Email changes require the initiating
  session, password proof, administrator step-up, and verified ownership of
  the new address. Confirmation queues an old-address notice and revokes all
  sessions and proofs in the same transaction. User and school suspension and
  role changes revoke affected access. Promotion requires MFA enrollment, and
  a school retains at least one active administrator. The gate passed 136 unit
  and API tests, 65 PostgreSQL integration tests, Prisma validation, build,
  typecheck, both local migration checks, and both dependency audits.
- Module 7 — authorization, throttling, and security auditing: complete.
  PostgreSQL throttling covers login, recovery,
  and public registration at the HTTP boundary. IP quotas apply across the
  platform and tenant routes, and account quotas are scoped to the trusted
  school or platform. Production uses a dedicated `RATE_LIMIT_HMAC_KEYS` value.
  MFA methods share a five-failure budget per flow. The final failure records
  an audit event. Pending enrollment and email proofs have a rolling one-minute
  replacement cooldown. Public school verification and tenant invitation
  resends replace old proofs and queue the new email transactionally.
  Tenant-boundary, authorization, and Postmark denials now record sampled audit
  events with keyed IP digests. The gate passed 151 unit and API tests, 75
  PostgreSQL integration tests, Prisma validation, build, typecheck, both local
  migration checks, and both dependency audits.
- Module 8 — in progress. The production API requires HTTPS via explicitly
  trusted proxy addresses, emits browser security headers, and keeps API
  responses out of caches. The README records the forwarding requirements for
  the deployed edge. Operational logs record route templates and diagnostic
  error codes, and Postmark metadata is limited to the outbox ID and message
  kind. Migrations manage runtime table grants. Tests verified forced row
  security and restricted privileges with both runtime accounts. The local
  gate passed 163 unit and API tests, 79 PostgreSQL integration tests, both
  dependency audits, build, typecheck, Prisma validation, and all 16 migrations
  on both local databases. Shadow replay matched the development schema.
  Production startup verifies database role separation and forced row security.
  A loopback smoke test of the compiled API accepted the restricted accounts
  and rejected swapped accounts before opening its listener. The deployed
  controls and independent test remain open.

Use `git status --short --branch` and `git log -5 --oneline` in the current
workspace to confirm which work is local and which checkpoints are committed.

## Module 5 implementation and verification

Implemented or substantially implemented:

- Prisma models and migrations for MFA method assurance, session-bound flows,
  passkey metadata, TOTP enrollment state/key versions, and recovery-code key
  versions.
- Environment validation for dedicated TOTP encryption, recovery-code HMAC,
  and WebAuthn RP configuration. Production requires distinct security keys.
- WebAuthn registration and authentication using
  `@simplewebauthn/server@14.0.0`.
- Exact WebAuthn challenge, origin, RP ID, ceremony type, user-presence, and
  user-verification checks.
- TOTP enrollment, encrypted storage, confirmation, verification, ±1 window,
  and atomic time-step replay prevention using `otpauth@9.5.1` plus Node
  constant-time comparison.
- Recovery-code generation, keyed digest storage, regeneration, and atomic
  single use.
- Password-reverification step-up flows bound to the exact session.
- Factor listing, enrollment, removal, recovery-code regeneration, preservation
  of minimum factors, other-session revocation, and current-session rotation.
- MFA-aware session assurance and session resolution.
- Platform school-approval HTTP route requiring recent passkey assurance.
- Pre-authentication and authenticated MFA routes mounted for platform and
  tenant namespaces with CSRF/origin/JSON protections.
- Passkey logic split into registration, authentication, repository, schema,
  controller, challenge-binding, and shared-service files.

The integration tests use ephemeral WebAuthn credentials to exercise the real
registration and signature verifier. They cover the two-passkey platform
minimum, exact origin and RP ID, single-use responses, sign-in, and step-up
session rotation. A bootstrap completed after the password proof expires
returns `LOGIN_REQUIRED` after registering both passkeys. The admin can then
sign in with fresh password verification and one of the enrolled keys.

PostgreSQL tests also verify TOTP and recovery-code replay prevention,
factor ownership and minimums, session rotation and revocation, and the
approval-to-first-login sequence. The checkpoint passed 133 unit and API
tests and 51 integration tests. Prisma validation and generation, build,
typecheck, and a frozen-lockfile install passed. Both dependency audits
reported no known vulnerabilities at the checkpoint.

## Migration state and rules

Recent authentication migrations are:

```text
20260902010000_add_mfa_and_step_up
20260902020000_refine_mfa_constraints
20260902030000_fix_mfa_factor_triggers
20260902040000_allow_scoped_school_auth_lock
20260902050000_fix_step_up_session_scope
20260902060000_add_platform_recovery_enrollment_state
20260902070000_bind_email_changes_to_session
20260902080000_align_email_change_session_binding
20260902090000_preserve_initial_administrator_scope_after_onboarding
```

All fifteen migrations were applied to the current laptop’s `silica_dev` and
`silica_test` databases. A fresh database must apply the entire
history from the repository after its local roles and databases are provisioned.

Never edit an applied migration. If database behavior needs another change,
create a later migration. Editing an applied migration creates checksum and
environment divergence.

The refinement migration intentionally:

- allows a session-bound MFA-enrollment flow to reuse password proof within the
  documented ten-minute recent-authentication window; and
- accepts any non-empty WebAuthn credential ID up to the defined bound rather
  than inventing a sixteen-byte protocol minimum.

On a new laptop, apply committed migrations only after local PostgreSQL roles
and databases are provisioned.

## Immediate continuation plan

1. Verify the deployment controls in the
   [production authentication runbook](AUTH_PRODUCTION_READINESS.md).
2. Verify the independent penetration test and remediation evidence before
   declaring authentication production-ready.

## Roadmap after Module 5

### Module 6 — recovery and security-sensitive changes

Implement tenant-resolved recovery, uniform enumeration-safe responses,
teacher/student reset, privileged administrator recovery, platform secure CLI
recovery, email changes, password changes, complete session/challenge
revocation, transactional state changes, and security events. Prove every
recovery and revocation requirement before marking it complete.

### Module 7 — authorization, throttling, and security auditing

Implement deny-by-default contextual authorization, tenant-safe user creation
and role changes, last-admin protection, HMAC-keyed PostgreSQL rate-limit
buckets with the exact documented limits, escalating temporary delays,
mass-assignment defenses, and append-only security events. Prove anonymous,
suspended, role, tenant, IDOR, and School A/School B cases.

### Module 8 — browser hardening and production readiness

Implement production HSTS, CSP including `frame-ancestors`, nosniff, strict
referrer policy, no-store coverage, exact proxy trust, configuration checks,
secret-exposure review, full RLS tests, dependency audits, and operational
readiness documentation.

Some production controls cannot be honestly completed through local code alone:
TLS, stable WebAuthn domains, exact deployed proxy trust, Postmark domain
authentication, SPF/DKIM/DMARC, webhook IP rules, backup restoration, time
synchronization, monitoring, alerting, incident procedures, and an independent
penetration test. Record these as deployment gates; never silently claim they
have happened.

## New-laptop setup

### 1. Clone and select the required runtime

```sh
git clone git@github.com:Emmyziung/silica.git
cd silica
nvm install 22.23.2
nvm use
corepack enable
pnpm install --frozen-lockfile
```

If the repository is private, configure the new laptop's own GitHub SSH key.
Never copy a private SSH key through this repository or chat.

### 2. Install and start PostgreSQL 17

Use a local PostgreSQL 17 installation. Docker Desktop is not required for this
project. Confirm that PostgreSQL listens only on loopback before using real
data.

### 3. Provision isolated local roles and databases

From the repository root:

```sh
./scripts/setup-local-postgres.sh
./scripts/harden-local-postgres.sh
./scripts/setup-prisma-shadow-database.sh
```

These scripts prompt interactively for local administrator credentials and
create fresh ignored environment files. Do not copy old database passwords into
Git or this guide.

### 4. Apply migrations and generate Prisma Client

```sh
pnpm db:migrate:deploy
pnpm db:migrate:test:deploy
pnpm --filter @school-saas/api prisma:validate
pnpm --filter @school-saas/api prisma:generate
```

### 5. Establish a clean baseline

```sh
pnpm typecheck
pnpm build
pnpm test:api
pnpm test:integration:api
pnpm security:audit
pnpm security:audit:prod
```

If resuming an unfinished branch, first run the focused tests relevant to its
latest work, fix those, and reserve the full commands for the milestone gate.

## Normal development commands

```sh
nvm use
pnpm dev:api
pnpm typecheck
pnpm build
pnpm test:api
pnpm test:integration:api
pnpm db:migrate:status
PRISMA_DATABASE_TARGET=test pnpm --filter @school-saas/api db:migrate:status
pnpm security:audit
pnpm security:audit:prod
```

Use `rg`/`rg --files` for repository search. Use `apply_patch` for deliberate
source edits. Do not overwrite existing user work, rewrite applied migrations,
or use destructive Git resets.

## Module workflow

For each remaining authentication module:

1. Derive a concrete requirement checklist from the authority document.
2. Inspect current code, schema, routes, tests, and migrations.
3. Design boundaries so routes, controllers, schemas, services, repositories,
   cryptography, and domain rules stay separate.
4. Implement the smallest coherent slice without weakening the final design.
5. Run focused tests for that slice.
6. Add adversarial tests: wrong tenant, wrong user, wrong role, replay,
   concurrency, expiry, stale proof, malformed input, suspended state, and
   secret disclosure.
7. Commit and push each meaningful slice after its focused verification passes.
8. At the module gate, run all prescribed checks and verify each requirement.
9. Update the authority checklist once the entire module gate passes.
10. Commit and push the module checkpoint.

## Git handoff rules

- Inspect `git status`, `git diff`, and recent commits before changing files.
- Preserve existing work in the current workspace before making changes.
- Do not commit `.env` or `.env.migration`.
- Do not amend or force-push unless the user explicitly requests it.
- Before a milestone commit, inspect the staged diff and verify no secret or
  generated Prisma client/build output is included.
- After committing, push to the configured upstream. If SSH authentication
  requires a passphrase, the user enters it locally; it must never be shared
  with Codex.

## Definition of authentication completion

Authentication is not complete merely because endpoints exist. Completion
requires a school administrator to register a school, verify email, receive
recent-passkey platform approval, enroll MFA, authenticate, create tenant users,
recover and change credentials safely, and manage sessions without cross-tenant
access, privilege escalation, credential replay, recovery bypass, secret
exposure, or attacker-triggered permanent lockout.

The final claim must be supported requirement by requirement by current source,
migrations, runtime behavior, tests, audits, and deployed operational evidence.
Until Modules 1–8 and every final production gate—including the independent
penetration test—are proven, describe the system as still in progress.
