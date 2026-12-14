# Silica project status

Last reviewed: 14 December 2026

Silica now has a mature multi-tenant results backend and a working first version of the staff and parent web experience. It is no longer an API-only repository, but it is also not yet a finished SaaS product.

The ordered plan for the remaining work is [Silica Product Completion — Modular Execution Plan](../school-saas-product-execution-plan.md).

## Current position

| Area | Built today | Important remaining work |
| --- | --- | --- |
| Foundation and tenancy | Express API, PostgreSQL, Prisma migrations, restricted runtime roles, RLS, school resolution, audit records, request IDs, validation and rate limits. | Production hosting, monitoring, backup restoration and external security verification. |
| Authentication | Registration/activation APIs, password login, sessions, CSRF, school-admin MFA, platform-admin passkeys, recovery, invitations, role changes and suspension. Staff and parent sign-in/activation/reset screens exist. | Public school-registration UI, platform-admin UI, account/security settings UI and deployed authentication gates. |
| Academic setup | Backend support for sessions, terms, classes, subjects, staff, assignments, students, enrollment, transfers, withdrawals, assessment schemes and grading schemes. Web screens cover a School setup readiness hub, classes, subjects, teachers, assignments, students, spreadsheet student import and enrollment. New schools remain empty until an administrator creates their real classes. | Browser controls for sessions/terms, assessment/grading configuration, transfers, withdrawals, archives and full staff-user administration. |
| Credits | Manual grants in the backend and school-admin allocation/balance screens. A term credit covers a student's subjects and corrections. | Payments, invoices, subscriptions/packaging, automatic grants and platform reconciliation screens. |
| Result entry | Subject-teacher roster, draft marks, server-calculated totals/grades, submission, cutoff handling, revision conflicts and credit enforcement. | Bulk result entry and larger operational queues/dashboards. |
| Review and release | Class-teacher report review/send, direct-admin policy, admin rejection of selected subjects, correction/resubmission, approval, bulk approval support, publication and immutable publication history. | Browser queue for corrections, targeted late entry, post-publication correction/version comparison, term-close guidance and admin audit views. |
| Result access | Parent portal for linked children and published subject results. | Student portal, richer term/history views, result notifications and printable/downloadable report cards. |
| Reporting | Backend result/publication data can be retrieved. | Print layouts, PDFs, batch report cards, school branding and data exports. |
| Product onboarding | Landing page and a preview of the intended sign-up journey. | Real school sign-up, platform review UI and first-school setup wizard. |

## Result workflow that is already built

The current browser implementation supports this pre-publication flow:

```text
Subject teacher saves and submits marks
→ class teacher reviews the complete report
→ class teacher sends it to the admin
→ admin approves, or rejects selected subjects with a reason
→ subject teacher sees the reason, corrects, and resubmits
→ class teacher sends the corrected report again
→ admin approves
→ admin publishes after the cutoff
→ linked parent views the published result
```

The backend also supports targeted late-entry cases and corrections after publication. Those rules preserve the last official version and can create a later official version, but the complete browser workflow for opening and managing those cases is still outstanding.

## What is in the repository

- `apps/api` — Express 5 API, domain services, PostgreSQL access, migrations, workers and tests.
- `apps/web` — Next.js landing page, staff portal, parent portal and server-side API integration.
- `docs` — feature guides, security/hardening notes, workflow documentation and test reports.
- `school-saas-*.md` — architecture, authentication, backend and remaining-product execution plans.

The browser acceptance test resets only the disposable local `silica_test` database, seeds two schools, and walks the main result path through the parent portal. Its current scope and observations are recorded in [the E2E report](testing/e2e-acceptance-report.md).

## What remains, in order

1. Complete self-service school setup screens.
2. Complete correction, publication-history and result-lifecycle screens.
3. Build report cards, printing and exports.
4. Build real school onboarding and the platform-admin portal.
5. Add billing, payments, invoices and automatic credits.
6. Add student access and result notifications.
7. Add bulk result entry and justified scale features.
8. Complete production operations, security evidence and backup restoration.
9. Run a controlled pilot before launch.

The Module 1 school-facing screens are implemented. Signing in no longer creates a placeholder class. In **School setup**, administrators can manage academic sessions and terms, and the calendar links to Results when unresolved reports block term closure. **Grading** manages published schemes and editable drafts. **Term rules** applies school defaults and advanced overrides and previews effective rules by class and subject. **Users** manages administrator and teacher invitations, role changes, and suspension with password and MFA verification for sensitive actions. On **Students**, administrators can transfer or withdraw students and archive profiles after their current placements end.

The readiness hub updates after setup changes and links to the relevant controls. When a term runs out of credits, the school can see the blocker and allocate credits after a platform operator grants them. The platform grant still requires the existing API. Browser-only setup for a school with zero term credits remains open.

Module 1 verification passed web and API typechecks and builds, 177 API tests, 95 standard PostgreSQL integration tests, and 11 tests on the disposable result-entry database. Both local migration targets reported 31 applied migrations. Production rendering was checked for empty and ready schools, the credit blocker, closed-term grading, and teacher access. In Chrome with a local fixture API, the calendar passed form focus, session creation, draft term scheduling, activation, closure, sidebar refresh, and mobile-width layout checks.

These steps and their completion gates are defined in the [product execution plan](../school-saas-product-execution-plan.md).

## Useful local commands

Run the API and web app in separate terminals:

```sh
corepack pnpm dev:api
corepack pnpm --filter @school-saas/web dev
```

Run the repeatable browser workflow from the repository root:

```sh
corepack pnpm test:e2e
```

The E2E command resets `silica_test`; it does not reset `silica_dev`.
