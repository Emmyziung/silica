# School SaaS Backend — Modular Execution Plan

## Purpose

This is the execution checklist for the backend described in `school-saas-backend-plan.md`.

Security requirements and verification gates are defined in `school-saas-security-standard.md` and apply to every module in this checklist.

Build in modules and complete each foundation before depending on it. Keep the architecture consistent throughout:

```text
Route → Middleware → Controller → Service → Domain/Repository → PostgreSQL
```

**Permanent rule:** Express handles HTTP. Business logic belongs in services/domain code. Tenant-owned database operations must always be tenant-scoped.

---

## Module 0 — Workspace & API Skeleton

**Goal:** Get a clean TypeScript/Express backend running.

- [x] Initialize monorepo/workspace.
- [x] Create `apps/api`.
- [x] Configure TypeScript in strict mode.
- [x] Configure Express app and server entry points.
- [x] Add environment validation.
- [x] Add Zod.
- [x] Add structured logging and request IDs.
- [x] Add centralized application errors/error middleware.
- [x] Add test runner and initial API test.
- [x] Add local development configuration (native PostgreSQL on this Mac).

**Done when:** API starts reliably, configuration is validated, errors/logs follow one convention, and tests run.

---

## Module 1 — Database & Tenant Foundation

**Goal:** Establish the data boundary every later module relies on.

- [x] Configure PostgreSQL.
- [x] Select and configure Prisma.
- [x] Establish migration workflow.
- [x] Create `School/Tenant` model.
- [x] Define tenant-aware repository conventions.
- [x] Implement tenant resolution.
- [x] Ensure tenant identity comes from trusted server context.
- [x] Add tenant isolation tests.

**Done when:** Multiple schools can exist and one tenant cannot access another tenant's records.

---

## Module 2 — Authentication & Authorization

**Goal:** Know who is making a request and what they are allowed to do.

The detailed and controlling implementation specification for this module is
`school-saas-authentication-plan.md`. Its eight authentication submodules must
be completed in order and satisfy their verification gates before this backend
module is marked complete.

- [x] Create user/account model.
- [x] Implement password hashing and login.
- [x] Implement authenticated request context.
- [x] Associate normal users with a tenant.
- [x] Add initial roles: platform admin, school admin, teacher.
- [x] Add authentication middleware.
- [x] Add basic role middleware.
- [x] Verify authenticated user belongs to resolved tenant.
- [x] Add auth/authorization tests.

**Done when:** Users can authenticate and protected endpoints enforce both tenant membership and permissions.

---

## Module 3 — Academic Structure

**Goal:** Model the school's academic environment.

Implement and test these modules:

1. [x] Academic sessions
2. [x] Terms and term status
3. [x] Classes
4. [x] Subjects
5. [x] Teachers
6. [x] Teacher → class/subject assignments
7. [x] Students
8. [x] Student enrollments

Preserve historical relationships through enrollment/assignment records rather than overwriting history.

**Done when:** A school admin can construct a complete academic structure for a term.

---

## Module 4 — Assessment & Grading Configuration

**Goal:** Make result rules configurable per school.

- [x] Create assessment scheme model.
- [x] Support configurable assessment components and maximum scores.
- [x] Create grading scheme model.
- [x] Validate grading boundaries and assessment totals.
- [x] Build pure score/total/grade calculation functions.
- [x] Add thorough boundary-condition unit tests.
- [x] Never hardcode CA/exam structures as universal rules.

**Done when:** Different tenants can use different assessment and grading systems and the backend can calculate authoritative results from either.

---

## Module 5 — Result Entry Vertical Slice

**Goal:** Complete the first real end-to-end business workflow.

Implement:

```text
Teacher authenticates
→ tenant resolved
→ class/subject selected
→ enrolled student loaded
→ scores submitted
→ teacher assignment verified
→ enrollment verified
→ active/open term verified
→ assessment limits verified
→ backend calculates total/grade
→ result persisted
→ audit event recorded
→ result returned
```

- [x] Result schema/model.
- [x] Result repository.
- [x] Result domain calculations.
- [x] Result service.
- [x] Thin result controller.
- [x] Validated result routes.
- [x] Result retrieval.
- [x] Cross-tenant and unauthorized-teacher tests.
- [x] Record manual term credit grants and let school admins allocate credits to enrolled students.
- [x] Spend the student's term credit and pin the offering's grading rules on the first score save.
- [x] Preserve result history and carry compatible scores during mid-term transfers.

**Done when:** An assigned teacher can enter valid scores and retrieve the calculated result, while unauthorized/cross-tenant attempts fail.

Run `bash scripts/test-result-entry.sh` to exercise the paid workflow through
the API on a disposable local PostgreSQL instance. The test covers concurrent
credit grants, activations, and score edits, plus access controls and transfers.

---

## Module 6 — Result Lifecycle

**Goal:** Prevent academic results from remaining unrestricted editable records.

Implement controlled transitions:

```text
DRAFT → SUBMITTED → APPROVED → PUBLISHED
```

- [x] Draft editing and cutoff rules.
- [x] Submit action.
- [x] Class-teacher sign-off by default, with a school-wide direct approval option.
- [x] Approval and publish actions with scoped permissions.
- [x] Result locking and immutable publication history.
- [x] Targeted correction cases before publication and through the first week of the next term.
- [x] Reject invalid state transitions and stale revisions.
- [x] Add lifecycle tests.

Use explicit business actions such as `/submit`, `/approve`, and `/publish`; do not let clients arbitrarily write status values.

**Done when:** Result state transitions are controlled, authorized, and tested.

[Result lifecycle and API guide](docs/result-lifecycle.md)

---

## Module 7 — Auditability & Data Protection

**Goal:** Make important academic mutations traceable.

- [x] Audit result creation, score changes, review, publication, corrections, and transfers.
- [x] Audit grading versions, term rules, and teaching assignment changes.
- [x] Record actor, school, resource, action, timestamps, and private before-and-after values.
- [x] Write append-only audit records on the server in the business transaction.
- [x] Provide tenant-scoped summaries to school admins.
- [x] Support student withdrawal and archival while retaining academic history.

**Done when:** Sensitive operations can be traced without clients being able to forge trusted audit history.

[Academic audit and archives guide](docs/academic-audit-and-archives.md)

---

## Module 8 — Backend Hardening

**Goal:** Make the completed foundation reliable enough to build on.

- [x] Review every tenant-owned repository/query for tenant scoping.
- [x] Verify tenant-aware unique indexes and add database checks for academic writes.
- [x] Verify transactions for multi-write operations and test rollback.
- [x] Standardize pagination/list responses.
- [x] Review validation and error codes.
- [x] Add rate limiting to sensitive endpoints where appropriate.
- [x] Review CORS, secrets, cookies/tokens, and production error behavior.
- [x] Expand integration tests around critical workflows.
- [x] Run the complete local checkpoint with `pnpm verify:backend`.

**Done when:** The backend's core security, consistency, tenancy, and failure behavior have been deliberately tested.

[Backend hardening guide](docs/backend-hardening.md)

---

## Module 9 — Expansion After the Core

The core is stable and expansion has started. Current status:

- [x] Bulk student imports.
- [ ] Bulk result entry.
- [ ] Result/report-card generation.
- [ ] Data exports.
- [x] Parent result access.
- [ ] Student result access.
- [x] Authentication and account email delivery infrastructure.
- [ ] Result publication notifications.
- [ ] Background jobs with Redis/BullMQ when justified.
- [ ] Object storage for generated/uploaded files.
- [ ] Production monitoring.

Product-facing expansion, onboarding, billing, reporting, and launch work now follows
`school-saas-product-execution-plan.md`.

---

## Execution Rule for Every Module

For each feature, follow this sequence:

```text
Define domain/data requirements
→ migration/schema
→ repository
→ service/business rules
→ validation
→ controller
→ route
→ tests
→ verify tenant isolation
→ mark complete
```

Do not move business logic into controllers to save time. Do not accept client-provided tenant identity as authoritative. Do not add infrastructure merely because it may be useful later.

---

## Core Backend Milestone

The first major backend milestone is reached when this works reliably:

```text
Create school
→ authenticate school user
→ configure academic session/term
→ create class and subject
→ create teacher and assignment
→ create and enroll student
→ configure assessment/grading
→ teacher enters scores
→ backend calculates result
→ submit/approve/publish result
→ retrieve published result
→ audit the workflow
```

At that point the project has a strong backend foundation and can support frontend development and broader product features.

## This Is Not the End of the Project

Completing this plan establishes the **core academic-results backend**, not the finished SaaS. The first staff portal, parent result access, and student import now exist. Remaining product work includes self-service academic configuration, complete correction screens, reporting, the student portal, billing/subscriptions, onboarding, exports, result notifications, operational tooling, production infrastructure, and other requirements discovered as the product evolves. Follow `school-saas-product-execution-plan.md` for the current delivery order.
