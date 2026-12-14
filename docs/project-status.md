# Silica project status

Last reviewed: 14 December 2026

Silica now has a mature multi-tenant results backend and a working first version of the staff and parent web experience. It is no longer an API-only repository, but it is also not yet a finished SaaS product.

The ordered plan for the remaining work is [Silica Product Completion — Modular Execution Plan](../school-saas-product-execution-plan.md).

## Current position

| Area | Built today | Important remaining work |
| --- | --- | --- |
| Foundation and tenancy | Express API, PostgreSQL, Prisma migrations, restricted runtime roles, RLS, school resolution, audit records, request IDs, validation and rate limits. | Production hosting, monitoring, backup restoration and external security verification. |
| Authentication | Registration/activation APIs, password login, sessions, CSRF, school-admin MFA, platform-admin passkeys, recovery, invitations, role changes and suspension. Staff and parent sign-in/activation/reset screens exist. | Public school-registration UI, platform-admin UI, account/security settings UI and deployed authentication gates. |
| Academic setup | The School setup readiness hub links to the academic calendar, assessment and grading schemes, term rules, classes, subjects, teacher assignments, and staff administration. The student workspace supports spreadsheet import, enrollment, transfer, withdrawal, and archival. New schools start without a placeholder class. | First-school onboarding and setup wizard. |
| Credits | Manual grants in the backend and school-admin allocation/balance screens. A term credit covers a student's subjects and corrections. | Payments, invoices, subscriptions/packaging, automatic grants and platform reconciliation screens. |
| Result entry | Subject-teacher roster, draft marks, server-calculated totals and grades, submission, cutoff and credit guidance, and stale-edit recovery. Results has term filters and counts for subject results, student reports, and corrections. | Bulk result entry and operational reporting. |
| Review and release | Class-teacher review, direct-admin policy, rejection of selected subjects, targeted late entry, correction and resubmission, approval, publication, official version comparison, term-close blockers, and administrator audit history. | Result notifications and bulk result entry. |
| Result access | Parent portal for linked children with published subject results and current issued report cards, including PDF downloads. | Student portal, richer term/history views, and result notifications. |
| Reporting | Versioned report cards, single-student and class printing and PDF downloads, school branding, and CSV/XLSX results and roster exports. | Production configuration for the pinned PDF browser. |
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

School administrators can open a targeted late-entry case from **Results → Class subjects** or a correction from a published result. A correction uses a working copy while the parent sees the current official version. When the administrator publishes the correction, the parent sees the new official version. Staff can compare official versions in **Publication history** and track reasons and deadlines in **Results → Corrections**. Administrators can open the unresolved reports from a term closure error and review academic events in **Results → Audit history**. See the [result lifecycle guide](result-lifecycle.md).

## What is in the repository

- `apps/api` — Express 5 API, domain services, PostgreSQL access, migrations, workers and tests.
- `apps/web` — Next.js landing page, staff portal, parent portal and server-side API integration.
- `docs` — feature guides, security/hardening notes, workflow documentation and test reports.
- `school-saas-*.md` — architecture, authentication, backend and remaining-product execution plans.

The browser acceptance test resets only the disposable local `silica_test` database, seeds two schools, and walks the main result path through the parent portal. Its current scope and observations are recorded in [the E2E report](testing/e2e-acceptance-report.md).

## What remains, in order

1. Build real school onboarding and the platform-admin portal.
2. Add billing, payments, invoices and automatic credits.
3. Add student access and result notifications.
4. Add bulk result entry and justified scale features.
5. Complete production operations, security evidence and backup restoration.
6. Run a controlled pilot before launch.

Module 1 is complete. New schools start without a placeholder class. In **School setup**, administrators can manage academic sessions and terms, and the calendar links to Results when unresolved reports block term closure. **Grading** manages published schemes and editable drafts. **Term rules** applies school defaults and advanced overrides and previews effective rules by class and subject. **Users** manages administrator and teacher invitations, role changes, and suspension with password and MFA verification for sensitive actions. On **Students**, administrators can transfer or withdraw students and archive profiles after their current placements end.

The readiness hub updates after setup changes and links to the relevant controls. The existing credit flow requires a platform operator to grant credits through the platform API. The school administrator then allocates those credits in **Manage credits**.

Module 1 verification passed web and API typechecks and builds, 177 API tests, 95 standard PostgreSQL integration tests, and 11 tests on the disposable result-entry database. Both local migration targets reported 31 applied migrations. On a fresh disposable PostgreSQL database, Chrome verified the empty-school state, calendar setup, scheme creation and publication, term defaults, and the change from the zero-credit blocker to all six areas ready after an operator grant and school-side allocation. Separate render and Chrome checks covered closed-term grading, teacher access, term closure, form focus, and mobile layout.

Module 2 verification passed web and API builds and typechecks, 177 API tests, 95 standard PostgreSQL integration tests, and 11 disposable result-entry tests. A native Chrome smoke test on disposable PostgreSQL covered credit recovery, stale marks and report versions, rejection and resubmission, term closure and late entry, closed-term republication, version comparison, audit history, and correction expiry. The result-entry integration suite verified that a linked parent sees the current official version during correction and the replacement after publication.

Module 3 is complete. Staff can use **Results → Report cards** to issue cards from frozen publication versions, print or download a class batch, and export published results or roster data. Native Chrome verified the approved subject grid, mixed assessment schemes, guardian access, spreadsheet round-trips, and byte-identical downloads of earlier cards and batches after a correction. The disposable PostgreSQL gate passed 12 tests on a fresh database with 33 migrations. See the [report cards guide](report-cards.md) for the PDF runtime configuration.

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
