# School SaaS Application Security Standard

**Status:** Mandatory project standard
**Version:** 1.0
**OWASP sources reviewed:** 2026-08-24
**Applies to:** Backend, future frontend, database, workers, storage, CI/CD, and production operations

## 1. Purpose and Authority

This document translates current OWASP guidance into concrete rules for the multi-tenant school results SaaS.

It is a mandatory companion to:

- `school-saas-backend-plan.md`
- `school-saas-backend-execution-plan.md`

When building or reviewing the system, all three documents must be considered together. If a product requirement and this security standard appear to conflict, stop and resolve the conflict explicitly. Do not silently weaken a security control to make implementation easier.

This is a project-specific interpretation of OWASP guidance, not an OWASP certification or claim of compliance.

## 2. Normative Language

- **MUST / MUST NOT**: required for this project.
- **SHOULD / SHOULD NOT**: expected unless a documented reason justifies another approach.
- **MAY**: optional and dependent on product needs.

Security exceptions must follow the process in Section 23.

## 3. Current OWASP Baseline

The project uses these official baselines:

1. [OWASP Top 10:2025](https://owasp.org/Top10/2025/) for broad web-application risk awareness.
2. [OWASP ASVS 5.0.0](https://owasp.org/www-project-application-security-verification-standard/) as the verifiable application-security requirements baseline.
3. [OWASP API Security Top 10:2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/) for API-specific risks.
4. The continuously maintained [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) for implementation guidance.

### ASVS target

- ASVS Level 1 controls apply from the beginning of development.
- ASVS Level 2 is the target for the production system because it processes student information and authoritative academic records.
- Selected Level 3 controls SHOULD be applied to platform administration, cross-tenant operational access, key management, and other exceptionally sensitive functions.
- The project MUST NOT claim ASVS compliance until the applicable requirements have been assessed and evidence has been recorded.
- ASVS references in project security records SHOULD include the pinned version, for example `v5.0.0-V1.2.4`.

OWASP standards and cheat sheets evolve. Their versions and material changes must be reviewed at least quarterly, before a major production release, and after a material security incident.

## 4. Protected Assets and Primary Threats

The most important protected assets are:

- student identity and profile information
- academic scores, grades, results, and report records
- teacher and administrator accounts
- password hashes, sessions, reset tokens, and authentication secrets
- tenant configuration, grading schemes, assignments, and enrollments
- audit history and result lifecycle evidence
- database backups, exports, uploaded files, and generated reports
- signing, encryption, database, storage, and third-party credentials

The security design MUST account for:

- an unauthenticated internet attacker
- a compromised teacher or school-administrator account
- a malicious user from another tenant
- an authorized user attempting an unauthorized action
- accidental cross-tenant access caused by a missing query filter
- privilege escalation and administrative misuse
- tampering with scores, grading rules, approvals, or published results
- automated login, import, export, and resource-exhaustion attacks
- compromised dependencies, build tooling, or third-party services
- accidental exposure through errors, logs, backups, or exports

## 5. Non-Negotiable Security Invariants

1. Tenant identity MUST come from trusted server-side context and MUST be bound to the authenticated user.
2. A client-provided tenant ID MUST NOT be treated as authorization.
3. Every tenant-owned read, write, update, delete, count, aggregate, search, export, and background job MUST be tenant-scoped.
4. Authentication alone never grants access; authorization MUST be checked for the requested action and resource.
5. Access is denied by default.
6. Controllers and route middleware MUST NOT be the only place where business authorization is enforced.
7. Official totals, grades, workflow states, and permissions MUST be calculated or decided by trusted backend code.
8. Input MUST be validated at every trust boundary, while business invariants remain enforced in services and domain code.
9. Sensitive data and credentials MUST NOT appear in URLs, logs, source control, client-visible errors, or analytics.
10. Security-sensitive multi-write operations MUST be transactional or use another explicitly reliable consistency pattern.
11. Important mutations MUST create server-generated audit records.
12. Every critical security control MUST have a negative test proving that forbidden behavior fails.

## 6. Tenant Isolation

Use the [OWASP Multi-Tenant Application Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html) as the implementation reference.

### Tenant context

- Tenant resolution MUST happen early in the request lifecycle.
- The resolved tenant MUST be verified as existing and active.
- The authenticated user MUST be verified as belonging to the resolved tenant, except for explicitly modeled platform-level operations.
- The tenant context passed to controllers and services MUST be immutable application context, not a raw request value.
- A development-only tenant header MAY be supported locally, but the server MUST validate it and it MUST be disabled or tightly controlled in production.
- Tenant identifiers received in bodies, query strings, or route parameters MUST be ignored for authorization unless the endpoint is an explicitly authorized platform operation.

### Database isolation

- All tenant-owned tables MUST have a non-null `tenant_id` or `school_id`.
- Repository methods for tenant-owned records MUST require `tenantId`; it must not be optional.
- Object lookups MUST use tenant and object identity together, such as `(tenant_id, id)`.
- Tenant-specific uniqueness MUST use composite constraints, such as `(tenant_id, admission_number)`.
- Tenant-owned relationships SHOULD use tenant-aware composite foreign keys where practical, preventing cross-tenant references at the database layer.
- Application code MUST NOT expose unrestricted ORM/database clients to controllers.
- Raw SQL MUST be exceptional, parameterized, reviewed, and tenant-scoped.
- PostgreSQL row-level security SHOULD be evaluated as defense in depth before production. It does not replace application-level scoping.

### Non-disclosure behavior

- Requests for another tenant's object SHOULD normally produce the same not-found response as a nonexistent object.
- The API MUST NOT reveal whether an identifier belongs to another school.
- Lists, counts, pagination totals, search suggestions, uniqueness errors, and timing-sensitive behavior MUST NOT leak cross-tenant information.

### Future shared infrastructure

- Cache keys MUST contain a validated tenant namespace.
- Queue jobs MUST carry trusted tenant context and workers MUST re-establish and validate that context.
- Storage paths, object metadata, and signed URLs MUST be tenant-scoped.
- Rate limits SHOULD include tenant-level limits so one school cannot exhaust shared capacity.

### Required tenant tests

For every tenant-owned resource, tests MUST cover:

- read by ID
- list and pagination
- create with a forged tenant ID
- update
- delete or archive
- search and filtering
- counts and aggregates
- bulk operations and exports, when present
- related-resource IDs belonging to a different tenant

## 7. Authentication and Session Security

Use the official OWASP guidance for [authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), [password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), and [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

### Passwords

- Passwords MUST be hashed, never encrypted or stored in plaintext.
- New password hashes MUST use Argon2id through a maintained library.
- The initial minimum Argon2id configuration is 19 MiB memory, 2 iterations, and parallelism 1. Parameters SHOULD be increased after measuring safe production latency and denial-of-service risk.
- Each password MUST receive a unique salt managed by the hashing library.
- Fast general-purpose hashes such as SHA-256 MUST NOT be used for password storage.
- Without MFA, passwords shorter than 15 characters MUST be rejected. The maximum accepted length MUST be at least 64 characters.
- Arbitrary composition rules such as requiring one symbol and one uppercase letter SHOULD NOT replace length and compromised-password checks.
- Common and known-compromised passwords SHOULD be blocked without sending the plaintext password to an untrusted service.
- Password comparisons MUST use the hashing library's safe verification function.

### Login and recovery

- Login, recovery, and account-discovery responses MUST resist user enumeration through messages, status codes, and materially different timing.
- Login and recovery endpoints MUST be rate-limited using an appropriate combination of account, IP, device, and tenant signals.
- Recovery tokens MUST be cryptographically random, single-use, short-lived, stored as hashes, and invalidated after use.
- Password changes MUST require an active authenticated session and re-verification appropriate to the risk.
- Password reset, privilege change, suspicious activity, and other high-risk events MUST invalidate or rotate relevant sessions.

### Sessions and tokens

- Session identifiers MUST contain at least 128 bits of cryptographically secure randomness and no meaningful user or tenant data.
- Browser authentication SHOULD prefer an opaque server-side session identifier in a `Secure`, `HttpOnly`, appropriately scoped `SameSite` cookie.
- Authentication tokens, session IDs, and refresh tokens MUST NOT be stored in browser `localStorage` or `sessionStorage`.
- Cookie-based state-changing requests MUST have an explicit CSRF defense.
- Session identifiers MUST rotate after authentication and privilege changes.
- Sessions MUST support expiration, server-side revocation, logout, and administrative revocation.
- Idle and absolute session timeouts MUST be defined before authentication is released.
- If JWTs are used, accepted algorithms MUST be allowlisted; signature and `iss`, `aud`, `exp`, and other applicable claims MUST be verified; unsecured tokens MUST be rejected; access tokens MUST be short-lived; and revocation/refresh behavior MUST be explicit.
- Tokens and session identifiers MUST never be logged. If correlation is required, log a non-reversible keyed or salted digest.

### Privileged accounts

- Platform-administrator accounts MUST register at least two WebAuthn passkeys
  or security keys. Email and TOTP MUST NOT be accepted as their MFA factor.
- School administrators MUST register at least one WebAuthn passkey or TOTP
  factor before receiving a fully authenticated session. Passkeys are the
  preferred factor and TOTP is the compatibility fallback.
- Email MUST NOT be treated as an administrator MFA factor. It may be used for
  verification, notifications, and initiation of a recovery flow that requires
  separate proof.
- MFA changes and destructive privileged actions MUST require recent password
  and MFA verification as defined in `school-saas-authentication-plan.md`.
- Result approvers SHOULD use MFA before production.
- Backend, database, and service accounts MUST NOT be usable through the normal user login interface.

## 8. Authorization and Business-Flow Security

Use the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

- Authorization MUST be denied by default and enforced server-side.
- Every non-public endpoint MUST check function-level authorization.
- Every access to an identified record MUST check object-level authorization and tenant ownership.
- Request and response properties MUST be explicitly allowlisted to prevent mass assignment and excessive data exposure.
- Role checks are only the first layer. Services MUST enforce contextual rules such as tenant, assignment, enrollment, term status, result status, and ownership.
- A teacher role MUST NOT grant access to every class, subject, student, or result in the tenant.
- Administrative operations MUST use explicit permissions rather than assumptions based only on route naming.
- Result transitions MUST occur only through explicit actions such as submit, approve, publish, and reopen.
- Clients MUST NOT directly set protected properties such as `tenantId`, roles, approval actors, calculated totals, grades, audit fields, or workflow states.
- Business flows MUST reject skipped, repeated, replayed, or out-of-order actions where those actions could violate integrity.
- Sensitive actions SHOULD support idempotency or replay protection where duplicate processing could cause harm.
- Cross-tenant platform operations, support access, and impersonation MUST NOT be introduced casually. If later required, they need explicit authorization, purpose, expiration, prominent audit records, and user-visible safeguards where appropriate.

Authorization tests MUST cover anonymous users, wrong roles, wrong tenant, correct role with wrong assignment, inactive users, closed terms, locked results, invalid transitions, and attempts to change protected fields.

## 9. Input Validation and Output Control

Use the [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html).

- Zod schemas MUST validate every external body, route parameter, query parameter, header used by application logic, webhook payload, import row, queue message, and third-party response.
- Schemas SHOULD reject unknown properties for mutation requests.
- Validation MUST use positive constraints: expected type, allowed values, format, length, numeric range, array size, and object depth.
- Identifiers MUST be validated before use.
- Pagination MUST have bounded page sizes.
- Request body and upload sizes MUST be limited before parsing or expensive processing.
- Accepted content types MUST be explicitly restricted. JSON endpoints MUST reject unexpected media types.
- Validation MUST occur before authorization-dependent resource loading when practical, without leaking resource existence.
- Client-side validation MAY improve usability but MUST NOT be a security control.
- The backend MUST independently calculate official totals, grades, pass/fail outcomes, positions, and lifecycle effects.
- Responses MUST use explicit DTOs or field selection. Raw ORM entities MUST NOT be returned automatically.
- Sensitive fields such as password hashes, reset-token hashes, internal permissions, deletion metadata, and private audit data MUST never be serialized to clients.

## 10. Injection and Database Safety

Use the [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html).

- Database access MUST use parameterized ORM queries or prepared statements.
- User-controlled values MUST never be concatenated into SQL, identifiers, sort expressions, or filters.
- Dynamic sort columns and directions MUST use an allowlist mapping.
- Raw SQL and migration scripts MUST receive specific review for injection, tenant scoping, locking, and privilege effects.
- The runtime database account MUST have only the privileges the API requires.
- Schema migration privileges SHOULD be separated from normal runtime privileges in production.
- OS commands MUST be avoided. If unavoidable, do not use a shell, pass fixed arguments, and never combine untrusted input into command strings.
- `eval`, dynamic code construction, unsafe deserialization, and untrusted template execution MUST NOT be used.

## 11. HTTP and Express Security

Use the [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) and [Node.js Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nodejs_Security_Cheat_Sheet.html).

- Production traffic MUST use HTTPS. TLS termination at a trusted proxy is acceptable when the proxy-to-application connection is appropriately protected.
- HSTS and other applicable security headers MUST be configured before production, normally using Helmet plus deliberate overrides.
- Express `x-powered-by` MUST remain disabled.
- `trust proxy` MUST be configured to the exact deployment topology, never enabled broadly without review.
- CORS MUST be disabled unless required. When required, origins, methods, and headers MUST be allowlisted; credentialed requests MUST NOT use wildcard origins.
- Sensitive responses MUST use appropriate `Cache-Control` directives.
- Unsupported HTTP methods and content types MUST be rejected.
- JSON/body limits, header limits, request timeouts, and response timeouts MUST be deliberate.
- Query strings MUST NOT carry passwords, tokens, API keys, or other credentials.
- Health endpoints MUST reveal only minimal status and MUST NOT expose configuration, stack versions, credentials, or internal dependency details publicly.
- Production source maps MUST not be publicly served.
- Management and debug endpoints MUST not be exposed publicly.
- The API route/version inventory MUST be maintained; deprecated and unused endpoints MUST be removed or deliberately disabled.

## 12. Error and Exceptional-Condition Handling

Use the [OWASP Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html).

- The API MUST use centralized error handling and one stable error-response convention.
- Expected application failures MUST use typed errors with stable, non-sensitive codes.
- Unexpected failures MUST return a generic response and a request ID, not a stack trace, SQL text, file path, dependency name, or internal error message.
- Detailed unexpected errors MUST be logged server-side with the request ID.
- Error handling MUST fail closed. An exception or timeout MUST NOT accidentally grant access, publish data, or continue a partially validated workflow.
- Multi-write operations MUST roll back on unexpected failure unless partial success is an explicit, tested product rule.
- Async failures, event-emitter errors, startup failures, and rejected promises MUST have deliberate handling.
- After a fatal process-level failure, the application SHOULD stop accepting traffic and terminate gracefully so the platform can restart it.
- Downstream calls MUST use timeouts, cancellation where supported, bounded retries, and safe retry rules.
- Error responses MUST use the correct HTTP status family and MUST NOT reveal whether a cross-tenant resource exists.

## 13. Logging, Monitoring, and Audit

Use the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

### Operational request logging

- Every request MUST have a validated or generated request ID returned in `x-request-id`.
- Structured logs SHOULD include request ID, tenant ID, actor ID, method, normalized path, status, duration, event type, and outcome when those values are available.
- Log entries MUST resist log injection; untrusted values require length and character constraints or safe structured serialization.
- Query strings and full request/response bodies MUST NOT be logged by default.

### Data prohibited from logs

Logs MUST NOT contain:

- passwords or password hashes
- session IDs, access tokens, refresh tokens, reset tokens, or API keys
- cookies or authorization headers
- encryption keys, database URLs, or connection strings
- full student/result payloads
- unnecessary names, dates of birth, addresses, or other personal data
- raw uploaded files or exported report contents

### Security and audit events

- Authentication success/failure, recovery, session revocation, authorization failure, privilege changes, tenant-context failures, validation attacks, and rate-limit events SHOULD be security logged.
- Result creation/change/submission/approval/publication/reopening, grading changes, assignments, exports, imports, and privileged administration MUST be audited.
- Audit records MUST be generated by trusted backend code and include tenant, actor, action, entity, outcome, timestamp, and relevant before/after facts.
- Audit recording SHOULD share the business transaction or use a reliable outbox when loss of the audit event would be unacceptable.
- Audit records MUST have stricter access controls than normal operational data and MUST not be client-forgeable.
- Repeated cross-tenant attempts, repeated authorization failures, account attacks, and suspicious exports SHOULD generate alerts before production launch.
- Log retention, access, backup, deletion, and incident-search procedures MUST be defined before production.

## 14. Secrets and Cryptography

Use the [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

- Secrets MUST NOT be committed to source control, baked into images, placed in URLs, or embedded in frontend bundles.
- `.env` files are for local development only and MUST remain ignored. Production secrets MUST come from an approved secret-management mechanism.
- Example environment files MUST contain placeholders, never real credentials.
- Secrets MUST have an owner, purpose, least-privilege scope, rotation mechanism, and revocation procedure.
- Separate environments MUST use separate secrets and database credentials.
- A suspected exposed secret MUST be revoked and rotated; deleting it from Git history alone is not remediation.
- Cryptography MUST use maintained, established libraries and safe algorithms. Custom cryptographic protocols are prohibited.
- Encryption keys MUST be stored separately from encrypted data where practical.
- Sensitive data and backups MUST be encrypted in transit and at rest using platform/database controls appropriate to the deployment.
- Key and secret rotation events MUST be audited without recording secret values.

## 15. Dependency, CVE, and Supply-Chain Security

Use the official OWASP guidance for [vulnerable dependency management](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html), [software supply-chain security](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html), and [NPM security](https://cheatsheetseries.owasp.org/cheatsheets/NPM_Security_Cheat_Sheet.html).

- Every dependency MUST have a current purpose. Avoid convenience packages for trivial code.
- Direct dependencies MUST use exact versions and the lockfile MUST be committed.
- CI and production builds MUST use frozen-lockfile installation.
- New packages MUST be checked for ownership, maintenance, release history, install scripts, transitive dependencies, license, and known advisories.
- Dependency install scripts MUST remain denied by default where tooling supports it. Required scripts need explicit review and approval.
- Production and development dependencies MUST be scanned for known vulnerabilities in CI and after dependency changes.
- `pnpm audit --prod` is a minimum production-dependency check, not a complete security assessment.
- Critical and high advisories affecting a reachable production dependency MUST block release unless a documented security exception proves the application is not affected or records a temporary mitigation.
- Automated `audit fix --force` or major upgrades MUST NOT be applied without reviewing code, migration notes, lockfile changes, and tests.
- Vulnerable dependencies SHOULD be upgraded, replaced, isolated, or removed promptly based on exploitability and impact.
- The project MUST use an actively supported Node.js release in production and keep base images and operating-system packages patched.
- Release artifacts SHOULD include a software bill of materials before production maturity.
- CI actions, containers, and build tools MUST be version-pinned and reviewed like application dependencies.
- Source control and CI SHOULD run secret scanning and dependency review.

### CVE handling procedure

1. Identify the affected direct or transitive package and exact installed version.
2. Determine whether the vulnerable code is present, reachable, and exposed in this deployment.
3. Upgrade, remove, replace, or mitigate the dependency.
4. Run type checks, automated tests, tenant-isolation tests, and targeted regression tests.
5. Record any temporary exception with evidence and an expiry date.
6. Re-scan the resulting lockfile and deployed artifact.

## 16. Resource Consumption and Abuse Prevention

- Rate limits MUST be added to authentication, recovery, invitations, imports, exports, report generation, publication, and other sensitive or expensive flows.
- Limits SHOULD combine IP, account, user, tenant, and endpoint context rather than relying on one global counter.
- Body size, array length, pagination size, export scope, upload size, decompressed size, and concurrency MUST be bounded.
- Database queries MUST use indexes and bounded result sets; unbounded table scans from public input are prohibited.
- Bulk operations MUST define maximum batch sizes and transaction behavior.
- CPU-heavy password hashing, parsing, grading, reporting, and file work MUST be measured for denial-of-service risk.
- External service calls MUST have timeouts, concurrency limits, cost limits, and controlled retries.
- One tenant MUST NOT be able to monopolize workers, queues, database connections, storage, or paid third-party capacity.

## 17. Outbound Requests and Third-Party APIs

Use the [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

- User-controlled arbitrary URLs MUST NOT be fetched by the backend.
- Where outbound destinations are required, schemes, hosts, ports, redirect behavior, and request methods MUST be allowlisted.
- Private, loopback, link-local, metadata-service, and internal management destinations MUST be blocked unless they are the explicit fixed destination.
- DNS resolution and redirects MUST not bypass destination validation.
- Third-party responses MUST be treated as untrusted input and validated against expected schemas and size limits.
- TLS certificate validation MUST remain enabled.
- Third-party credentials MUST be scoped, rotated, and excluded from logs.
- Webhook authenticity, replay resistance, timestamps, and payload limits MUST be verified before processing.
- Failures in external systems MUST not silently weaken authorization, tenant isolation, or result integrity.

## 18. Files, Imports, Exports, and Object Storage

Use the [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

- Allowed file types, extensions, content signatures, and size limits MUST be explicit per feature.
- File names supplied by users MUST NOT become storage paths. Generate server-side names.
- Files MUST be stored outside executable/web roots with tenant-scoped paths and metadata.
- File ownership MUST be rechecked before download, export, replacement, or deletion.
- Signed download URLs MUST be short-lived and limited to the intended tenant object and operation.
- Archives MUST have compressed and expanded size, file-count, nesting, and path-traversal limits.
- Malware scanning SHOULD be added before uploaded files become available to other users.
- CSV imports MUST validate every row and protect against partial writes according to the product rule.
- Spreadsheet exports MUST neutralize formula-injection cells.
- Exports MUST be authorized, bounded, audited, and protected from predictable URLs.

## 19. Data Protection and Privacy

- Collect only information required for a defined product purpose.
- Optional sensitive student fields MUST not be added merely because they may be useful later.
- Data classification and retention rules MUST be defined before production.
- Production personal data MUST NOT be copied into local development or test fixtures.
- Test data MUST be synthetic.
- Database backups and exports MUST receive the same or stronger protection as the primary database.
- Access to bulk student data and exports MUST be more restrictive than ordinary record access.
- Historical academic integrity, legal deletion obligations, and tenant offboarding requirements MUST be reconciled through explicit retention/archive workflows.
- Deletion, anonymization, archival, and export actions MUST be authorized and audited.
- API responses and logs MUST minimize personal data.

## 20. Deployment and Infrastructure Security

- Production configuration MUST fail startup when required settings are missing or invalid.
- Development defaults, debug modes, stack traces, sample credentials, and permissive CORS MUST be disabled in production.
- PostgreSQL MUST not be publicly exposed and MUST require authenticated encrypted connections in production.
- Database users, application processes, containers, and cloud identities MUST use least privilege.
- Containers SHOULD run as a non-root user, use minimal trusted base images, and avoid unnecessary tools and capabilities.
- Images MUST NOT contain `.env` files, source-control metadata, local databases, or build credentials.
- Production images and hosts MUST be scanned and patched for known vulnerabilities.
- Network access SHOULD be restricted to required inbound and outbound paths.
- Backups MUST be encrypted, access-controlled, monitored, and restoration-tested.
- Time synchronization MUST be reliable for authentication, expiry, audit, and incident reconstruction.
- Security headers and TLS configuration MUST be checked at the deployed edge, not only in application tests.

## 21. Secure Development and Review Workflow

Every feature follows this security-aware sequence:

```text
Define assets and abuse cases
→ define tenant and authorization rules
→ schema and database constraints
→ tenant-scoped repository
→ service and domain invariants
→ strict input/output schemas
→ thin controller and route
→ operational/security/audit logging
→ positive and negative tests
→ dependency and configuration checks
→ review against this standard
```

Code review MUST ask:

- Where does tenant context originate, and can a client influence it?
- Does every database path include tenant scope?
- What roles and contextual attributes authorize this action?
- Can protected properties be mass-assigned?
- What happens if requests are repeated, reordered, concurrent, or partially fail?
- What data reaches logs and responses?
- Are sizes, counts, time, retries, and external calls bounded?
- Is a new dependency or secret introduced?
- What negative tests prove isolation and denial?

## 22. Security Verification Gates

### Every change

- strict TypeScript passes
- build passes
- relevant automated tests pass
- inputs and outputs are allowlisted
- logs and errors contain no secrets or unnecessary personal data
- tenant and authorization negative cases are tested
- new dependencies are reviewed

### Database or tenant changes

- non-null tenant ownership is present where required
- tenant-aware unique and relationship constraints are reviewed
- every query path, aggregate, and transaction is scoped
- School A versus School B integration tests pass

### Authentication or authorization changes

- anonymous, inactive, wrong-role, wrong-tenant, and wrong-context cases fail
- session/token rotation, expiry, revocation, and replay behavior are tested
- responses do not permit account or cross-tenant enumeration
- brute-force and resource limits are verified

### Before production release

- ASVS 5.0 Level 1 and Level 2 applicability has been reviewed with evidence
- OWASP Top 10:2025 and API Security Top 10:2023 mappings have been reviewed
- dependency, secret, static-analysis, and container scans pass or have approved exceptions
- tenant-isolation suite passes against PostgreSQL
- backup restoration has been tested
- TLS, security headers, cookies, CORS, and production error behavior have been tested at the deployed edge
- logging, alerting, retention, and incident-response ownership are defined
- a security-focused penetration test is strongly recommended before handling real student data

### Baseline commands

These are minimum local/CI checks as the corresponding tooling becomes available:

```sh
pnpm typecheck
pnpm build
pnpm test
pnpm audit --prod
pnpm audit
pnpm install --frozen-lockfile
```

Passing these commands does not prove the application is secure. They supplement design review, authorization tests, ASVS verification, and deployment testing.

## 23. Security Exceptions

A required control may be deferred only through a written exception containing:

- the exact control and affected feature
- the risk and potentially affected tenants/data
- why the control cannot currently be met
- compensating controls
- an accountable owner
- a review and expiry date
- explicit approval

Exceptions MUST be temporary, discoverable in the repository, and reviewed before release. Expired exceptions block release. Security controls MUST NOT be bypassed through undocumented comments, flags, environment settings, or special accounts.

## 24. OWASP Risk Mapping

### OWASP Top 10:2025

| Risk | Primary project response |
|---|---|
| A01 Broken Access Control | Deny by default, tenant-scoped repositories, contextual service authorization, negative isolation tests |
| A02 Security Misconfiguration | Validated environment, hardened Express/HTTP/database/container configuration, no debug exposure |
| A03 Software Supply Chain Failures | Exact dependencies, lockfile, frozen installs, install-script review, CVE scanning, SBOM |
| A04 Cryptographic Failures | TLS, Argon2id, managed secrets and keys, protected backups, no custom crypto |
| A05 Injection | Zod boundaries, parameterized database access, allowlisted dynamic values, no shell composition |
| A06 Insecure Design | Abuse cases, explicit result lifecycle, tenant trust boundaries, secure feature review |
| A07 Authentication Failures | Secure password/session design, generic errors, throttling, MFA for privileged accounts |
| A08 Software or Data Integrity Failures | Locked dependencies, trusted CI, transactions, server-side calculations, controlled result transitions |
| A09 Security Logging and Alerting Failures | Structured request logs, audit trails, security events, alerting and retention |
| A10 Mishandling of Exceptional Conditions | Central error handling, fail-closed behavior, timeouts, rollback, graceful fatal handling |

### OWASP API Security Top 10:2023

| Risk | Primary project response |
|---|---|
| API1 Broken Object Level Authorization | Tenant plus object lookups and resource authorization on every ID |
| API2 Broken Authentication | Hardened login, password storage, sessions, recovery, throttling, and MFA |
| API3 Broken Object Property Level Authorization | Strict mutation schemas and explicit response DTOs |
| API4 Unrestricted Resource Consumption | Rate limits, body/batch/page limits, timeouts, quotas, and concurrency controls |
| API5 Broken Function Level Authorization | Explicit permissions and service-level contextual rules |
| API6 Unrestricted Access to Sensitive Business Flows | Controlled result lifecycle, replay/idempotency rules, auditing, and automation limits |
| API7 Server-Side Request Forgery | Fixed or allowlisted outbound destinations with network and redirect controls |
| API8 Security Misconfiguration | Environment validation, hardened headers/CORS/errors, deployment checks |
| API9 Improper Inventory Management | Maintained route/version inventory and removal of debug/deprecated endpoints |
| API10 Unsafe Consumption of APIs | Validate third-party responses, enforce TLS/timeouts, least-privilege credentials |

## 25. Primary OWASP References

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/)
- [OWASP ASVS 5.0.0 project and downloads](https://owasp.org/www-project-application-security-verification-standard/)
- [OWASP API Security Top 10:2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)
- [Multi-Tenant Application Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)
- [Node.js Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nodejs_Security_Cheat_Sheet.html)
- [REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- [Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
- [SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)
- [Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html)
- [Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html)
- [Software Supply Chain Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html)
- [SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

---

This standard must remain practical and testable. When implementation teaches us something new, update the rule and its evidence rather than allowing security decisions to live only in code or conversation.
