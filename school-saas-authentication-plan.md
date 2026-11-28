# School SaaS Authentication Plan

## Authority and completion target

This document is the implementation authority for authentication and authorization. It supplements `school-saas-backend-plan.md`, `school-saas-backend-execution-plan.md`, and `school-saas-security-standard.md`. Where an older authentication note conflicts with this document, this document controls.

Authentication is complete only when a school administrator can register a school, verify their email, receive platform approval, enroll MFA, authenticate, create tenant users, and manage their sessions without cross-tenant access, privilege escalation, credential replay, or recovery bypass.

The implementation uses PostgreSQL-backed opaque sessions, same-origin secure cookies, tenant-bound authorization, Postmark email delivery, WebAuthn passkeys, TOTP authenticator apps, PostgreSQL row-level security, and database-backed abuse protection. Email is never an administrator MFA factor.

## Implementation progress

- [x] Module 1 — Identity, tenancy, and database enforcement
- [x] Module 2 — Passwords and authentication primitives
- [x] Module 3 — Registration, activation, approval, and email
- [x] Module 4 — Sessions, cookies, CSRF, and request identity
- [x] Module 5 — Passkeys, TOTP, recovery codes, and step-up
- [ ] Module 6 — Recovery and security-sensitive changes
- [ ] Module 7 — Authorization, throttling, and security auditing
- [ ] Module 8 — Browser hardening and production readiness

## Module 1 — Identity, tenancy, and database enforcement

- Add `PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `TEACHER`, and `STUDENT` roles.
- Add `INVITED`, `PENDING_VERIFICATION`, `ACTIVE`, and `SUSPENDED` user states.
- Expand school states to `PENDING_EMAIL_VERIFICATION`, `PENDING_PLATFORM_APPROVAL`, `ACTIVE`, and `SUSPENDED`.
- Require email for every account and a tenant-unique username for students.
- Enforce normalized tenant-aware email and username uniqueness in PostgreSQL.
- Permit `schoolId = null` only for platform administrators.
- Add persistence for sessions, authentication flows and challenges, passkeys, TOTP credentials, recovery codes, email outbox records, provider webhook events, rate-limit buckets, and append-only security events.
- Apply forced PostgreSQL RLS to tenant-owned authentication tables. Tenant work sets trusted tenant context transaction-locally; the tenant runtime role neither owns tables nor bypasses RLS.
- Use a separate least-privileged management database role/client for public onboarding and platform operations. Keep its URL in the existing environment files.
- Mount public and platform routes before tenant middleware. Production tenant resolution uses a trusted hostname; `x-school-slug` remains development-only.
- Add a secure interactive CLI for the first platform administrator. Public registration can never create a platform administrator.

**Gate:** database constraints and integration tests prove that School A cannot access School B authentication records, including when application queries omit a tenant filter.

## Module 2 — Passwords and authentication primitives

- Hash passwords with a reviewed Argon2id implementation using at least 19 MiB memory, two iterations, and parallelism one, then tune upward after measuring production-safe latency.
- Accept 15–128 characters without trimming, composition rules, or silent truncation.
- Block common and compromised passwords without transmitting plaintext.
- Use safe library verification, unique salts, dummy verification for nonexistent accounts, and rehash outdated hashes after successful login.
- Generate high-entropy verification, activation, and recovery tokens with a cryptographically secure generator.
- Protect short email ownership codes with HMAC-SHA-256 and a versioned key outside PostgreSQL.
- Bind every challenge to its user, tenant, purpose, target, and authentication flow.
- Consume challenges atomically; attempt counting, expiry validation, and consumption must not be separable or raceable.
- Use these lifetimes: verification/activation 24 hours, password recovery 15 minutes, WebAuthn/login/step-up flows 5 minutes, and email-change ownership codes 10 minutes.
- Replace older challenges on resend, allow no more than five attempts, and never log secrets.

**Gate:** password policy, rehashing, enumeration, expiry, purpose-binding, attempt-limit, and concurrent replay tests pass.

## Module 3 — Registration, activation, approval, and email

- Public registration accepts school name, slug, timezone, initial administrator details, password, and CSRF proof.
- Create the pending school, administrator, and verification outbox record transactionally.
- Email verification advances the school to `PENDING_PLATFORM_APPROVAL`.
- A platform administrator with recent passkey verification must approve the school before tenant login.
- The initial school administrator must enroll a passkey or TOTP before receiving a full session.
- School administrators create tenant-bound users. Teachers authenticate with email; students authenticate with tenant-scoped username; every user has an email and chooses their own password through a single-use activation flow.
- Integrate Postmark behind a provider interface and PostgreSQL outbox with retry, backoff, dead-letter state, and a global cost circuit breaker.
- Generate links only from configured trusted platform and tenant origins, never an incoming `Host` header or arbitrary return URL.
- Use URL fragments for client-submitted secrets, disable email tracking, and apply `Referrer-Policy: no-referrer`.
- Protect Postmark webhooks with HTTPS, HTTP Basic Authentication, trusted-proxy-aware Postmark IP allowlisting, schema validation, and idempotent processing. Postmark webhooks are not cryptographically signed.

**Gate:** registration, verification, approval, activation, outbox retry, and webhook replay tests pass without losing messages or exposing secrets.

## Module 4 — Sessions, cookies, CSRF, and request identity

- Password success for an MFA-protected account creates only a five-minute single-purpose pre-authentication flow.
- After all required factors succeed, create a 256-bit opaque session token and store only its SHA-256 digest.
- Store ownership, tenant, role snapshot, creation/activity times, idle and absolute expiry, revocation, and recent password/MFA timestamps.
- Apply 30-minute idle/8-hour absolute limits to administrators and 60-minute idle/12-hour absolute limits to teachers and students.
- Allow five active sessions per user and revoke the oldest transactionally when the limit is exceeded.
- Use `__Host-silica.sid; Secure; HttpOnly; SameSite=Lax; Path=/` with no `Domain` in production.
- Require a signed double-submit CSRF token plus strict `Origin` and `Sec-Fetch-Site` validation for every unsafe request, including login and registration.
- Rotate sessions after login, MFA, step-up, recovery, password/email/MFA changes, and privilege changes.
- Support self-owned session listing, individual revocation, logout, and logout-all. A self-service session ID can never target another user.
- Attach an immutable authenticated context containing the internal session ID, user ID, tenant ID, role, and authentication timestamps—never the cookie token.
- Enforce tenant route order: tenant resolution, authentication, coarse role check, controller, and contextual service/repository authorization.

**Gate:** cookie, CSRF, fixation, rotation, concurrency, expiry, ownership, and revocation tests pass.

## Module 5 — Passkeys, TOTP, recovery codes, and step-up

- Platform administrators must register at least two WebAuthn passkeys/security keys. Email and TOTP cannot satisfy platform-administrator MFA.
- School administrators must register at least one passkey or TOTP factor. Passkeys are preferred; TOTP is the compatibility fallback.
- Validate exact WebAuthn origins and RP ID, user verification, ceremony type, challenge, signature, and authenticator data. Challenges are short-lived and single-use.
- Store only passkey credential IDs, public keys, counters, transports, and necessary metadata. Private keys remain on the device.
- Implement standard 30-second, six-digit TOTP compatible with Google Authenticator and other TOTP apps. No Google API is used.
- Encrypt TOTP secrets with versioned authenticated encryption and a key outside PostgreSQL. Never return the secret after enrollment confirmation.
- Permit one time-step of clock skew and atomically reject reuse of a TOTP time step.
- Generate ten high-entropy, single-use recovery codes, display them once, and store only keyed digests.
- Require password re-verification and recent MFA to add/remove factors or regenerate recovery codes when a factor already exists.
- Define recent authentication as password plus required MFA within the previous ten minutes.
- Require step-up for school approval, email/password/MFA changes, administrator creation or promotion, security-setting changes, credential reset of another user, and destructive privileged actions.

**Gate:** passkey, TOTP, time-window/replay, recovery-code, factor-management, and step-up tests pass.

## Module 6 — Recovery and security-sensitive changes

- Resolve the school before tenant recovery; never search tenant-scoped emails globally.
- Keep platform-administrator recovery under a separate platform route and identity namespace.
- Return the same recovery response regardless of account existence.
- Teachers and students may reset a password with a valid email recovery token.
- School administrators additionally prove an enrolled factor or recovery code. Platform administrators use a passkey or recovery code. Loss of every platform factor uses an audited secure CLI procedure, never email-only recovery.
- Email changes require recent password verification, administrator step-up where applicable, new-address confirmation, old-address notification, and trusted-origin links.
- Password reset, compromised recovery, suspension, or email change revokes all sessions and outstanding challenges.
- Password change revokes other sessions, rotates the current session, and invalidates recovery/login challenges.
- Role change revokes all sessions and challenges. MFA changes revoke other sessions, rotate the current session, and invalidate pre-authentication flows. School suspension revokes every tenant session.
- Make every recovery and credential-change operation transactional and security-audited.

**Gate:** enumeration, privileged recovery, transactional change, and complete revocation tests pass.

## Module 7 — Authorization, throttling, and security auditing

- Deny by default and require active user, active school, correct tenant, permitted role, and contextual service authorization.
- Never accept `schoolId` as tenant authorization. Prevent mass assignment of roles, tenant IDs, security state, verification state, and audit fields.
- School administrators may create school administrators, teachers, and students only in their tenant. Creating/promoting an administrator requires recent MFA.
- Platform administrators are created or recovered only through the secure platform process.
- Role changes cannot create platform administrators, cross tenant boundaries, or remove the last active school administrator.
- Use PostgreSQL rate-limit buckets keyed by HMAC digests of IP, tenant, and normalized identifier.
- Initial limits: login 30/IP and 5/account per 15 minutes; MFA 5/flow; resend/enrollment restart no faster than one minute; recovery 3/account and 20/IP per hour; registration 3/IP per hour and 10/IP per day.
- Use temporary escalating delays, never permanent attacker-triggerable lockout.
- Record append-only security events for authentication, MFA, recovery, sessions, approval, role changes, tenant mismatches, throttling, credential changes, and rejected webhooks.
- Never log passwords, cookies, session tokens, challenge secrets, OTPs, TOTP secrets, recovery codes, authorization headers, or full email bodies.
- Accept and monitor the explicit risk that public registration initially uses database rate limits without CAPTCHA/Turnstile.

**Gate:** anonymous, suspended, role, tenant, mass-assignment, last-admin, session-IDOR, rate-limit, and School A/School B tests pass.

## Module 8 — Browser hardening and production readiness

- Enable production HSTS, `Cache-Control: no-store` on authentication/security responses, a strong CSP with `frame-ancestors`, `X-Content-Type-Options: nosniff`, and a strict referrer policy.
- Configure exact production proxy trust before using forwarded host, protocol, or client IP.
- Keep credentialed CORS disabled because frontend and API are same-origin.
- Validate configuration with Zod and add values only to the existing `.env` and `.env.example`; create no additional environment files.
- Run focused tests after each module and the complete suite at module milestones.
- Run typecheck, build, development/test migrations, unit/API/integration tests, and full/production dependency audits.
- Verify that responses, redirects, logs, and Postmark metadata do not expose secrets.
- Test RLS with the restricted tenant and management roles, including deliberate missing-tenant-filter queries.
- Before production, configure TLS, stable WebAuthn origins/RP ID, exact proxy trust, Postmark domain authentication, SPF/DKIM/DMARC, webhook IP rules, backup restoration, time synchronization, monitoring, alerting, and incident procedures.
- Require an independent penetration test before declaring authentication production-ready.

**Gate:** all automated checks and production controls pass with no unresolved critical or high findings.

## Locked architecture decisions

- PostgreSQL stores sessions, challenges, MFA records, rate limits, audit events, and the email outbox; Redis is not required.
- Browser authentication uses opaque cookies, not JWTs or browser storage.
- Email is not an administrator MFA factor.
- Platform administrators require two passkeys; school administrators require a passkey or TOTP.
- Postmark is the transactional email provider.
- Public signup requires email verification and manual platform approval.
- Students require email plus a tenant-scoped username.
- Frontend and API remain same-origin; credentialed CORS stays disabled.
- No social login, SSO, SMS MFA, impersonation, or CAPTCHA is included in this milestone.
- Existing environment files remain the only environment files.
