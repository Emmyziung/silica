# Silica Product Completion — Modular Execution Plan

## Purpose

This is the controlling execution plan for turning the completed core results backend and current staff/parent preview into a usable, deployable SaaS product.

It continues from the backend plans rather than replacing their architecture, tenancy, authentication, or security rules:

- `school-saas-backend-plan.md`
- `school-saas-backend-execution-plan.md`
- `school-saas-authentication-plan.md`
- `school-saas-security-standard.md`
- `AUTH_PRODUCTION_READINESS.md`

The current implementation status is summarized in `docs/project-status.md`.

## Current baseline

Already built:

- multi-tenant Express/PostgreSQL backend with RLS, authentication, MFA, auditing, academic setup, credits, grading, results, review, publication, and correction rules;
- Next.js landing page, staff portal, and parent result portal;
- browser screens for classes, subjects, teacher assignments, students, student import, enrollment, parent access, manual credit allocation, score entry, class-teacher review, admin rejection/approval, publication, and parent result viewing;
- a repeatable browser workflow from staff sign-in through parent result viewing.

This baseline is not the finished SaaS. Some backend capabilities still lack product screens, and reporting, billing, onboarding, operations, and deployment remain incomplete.

## Permanent execution rules

For every module:

1. Confirm the user journey and acceptance criteria before changing the schema or UI.
2. Reuse existing backend rules instead of duplicating business logic in Next.js.
3. Keep tenant and identity values server-derived.
4. Add and run focused verification appropriate to the changed rules. Playwright E2E tests are not compulsory for each checkpoint or module; run them only when the user explicitly requests them.
5. Preserve audit history and published records.
6. Run the relevant build, typecheck, focused tests, and migration checks for the work being completed.
7. At every meaningful verified checkpoint—not only at module completion—make an accurate commit and push it to the configured upstream branch.
8. Update `docs/project-status.md` and this checklist at each completed checkpoint.
9. Do not introduce Redis, queues, or object storage until a completed feature actually needs them.

---

## Module 1 — Complete self-service school setup

**Goal:** A school administrator can configure a new school without database seeds or direct API calls. The platform operator issues the initial term credit grant through the existing platform API.

Checkpoint progress:

- [x] Add the persistent School setup hub and readiness checks for the active term, academic structure, grading, teachers, enrollment, and credits.
- [x] Stop silently creating a starter class when an administrator signs in; new schools now begin with an honest empty state.

- [x] Add academic-session creation and management screens.
- [x] Add term creation, activation, closing, and next-term scheduling screens.
- [x] Add assessment-scheme creation, preview, publication, and version screens.
- [x] Add grading-scheme creation, preview, publication, and version screens.
- [x] Add term-wide and class/subject grading-configuration screens.
- [x] Expose student transfer, withdrawal, and archival flows already supported by the backend.
- [x] Complete school-user administration for invitations, resend, role changes, and suspension.
- [x] Show clear setup blockers when no term, grading configuration, teacher, enrollment, or credit is available.
- [x] Verify that the school administrator can allocate operator-granted credits and reach ready status in the browser.

**Complete.** A newly approved school can create its academic structure, configure grading, invite staff, and enroll students in the browser. After the platform operator grants term credits, the school administrator allocates them in **Manage credits** and sees the updated status in **School setup**. Payments and automatic grants remain in Module 5.

---

## Module 2 — Complete the result lifecycle in the browser

**Goal:** Every supported result state and recovery path is usable without direct API calls.

Already present: subject submission, class-teacher send, admin rejection of selected subjects, teacher correction/resubmission, approval, publication, and parent viewing.

- [x] Add staff subject-result, student-report, and correction queues with filters, counts, and active or closed term navigation.
- [x] Add admin late-entry candidates and a targeted late-entry or correction form.
- [x] Add post-publication correction screens while keeping the current official version visible.
- [x] Show correction deadlines, expired cases, and the reason for each correction.
- [x] Add publication-history viewing and comparison between official versions.
- [x] Expose term-close blockers and guide the admin to unresolved reports.
- [x] Complete browser handling for stale revisions, missing credits, closed windows, and changed report versions.
- [x] Add audit-history screens appropriate for school administrators.

**Complete.** Staff use the Results workspace to manage submissions, report review, late entry, corrections, and republication. Administrators can find the reports blocking term closure and review academic events. Parents continue to see the current official result while a correction is in progress.

---

## Module 3 — Report cards, printing, and exports

**Goal:** Published results become useful school documents, not only portal records.

- [x] Agree on report-card content, including optional comments, signatures, and class positions.
- [x] Separate school settings from fixed academic and student fields.
- [x] Build a print-friendly HTML report card from immutable issued versions.
- [x] Add single-student and whole-class printing.
- [x] Generate deterministic single-card and class PDFs from the approved marks grid.
- [x] Add school branding and validated, versioned logo uploads.
- [x] Add CSV/XLSX exports for permitted result and roster data.
- [x] Protect unpublished information and enforce tenant and role access for HTML, PDF, and data exports.
- [x] Store versioned logos in PostgreSQL and generate PDFs on demand. Use object storage if persisted output is needed later.

**Complete.** Schools can preview, issue, print, and download report cards and class batches from immutable published data in **Results → Report cards**. They can also export permitted results and roster data. See the [report cards guide](docs/report-cards.md) for use and renderer setup.

---

## Module 4 — School onboarding and platform operations

**Goal:** Schools can enter the product and platform operators can manage them without CLI/API-only workflows.

- [x] Replace the landing-page sign-up preview with the real school-registration flow.
- [x] Connect email verification, resend, approval state, and activation screens.
- [x] Build a protected platform-admin portal on its own HTTPS origin using the existing passkey requirements.
- [x] Add platform queues for pending schools, approval and rejection decisions, and reopening requests.
- [x] Add school suspension and reactivation controls and security-event visibility.
- [x] Add manual credit-grant and reconciliation screens as the fallback before automated billing.
- [x] Send first-time school administrators to the existing Module 1 setup checklist after MFA.
- [x] Provide clear pending, rejected, suspended, and recovery states.

**Complete locally.** A school can register, be reviewed, activate its administrator, and reach School setup in the browser. Operators use their separate local portal for review, access controls, and credits. See the [local setup instructions](README.md#school-registration-and-operator-portal) and [production authentication gates](AUTH_PRODUCTION_READINESS.md).

---

## Module 5 — Billing, payments, and automatic credits

**Goal:** Replace manual credit grants with an auditable commercial workflow while retaining a controlled operator fallback.

- [x] Set the price at ₦900 per school credit through Paystack hosted checkout. Purchase and balance are school-wide. Each allocated credit covers one student for one term.
- [x] Carry unallocated credits across terms. Warn when the school balance cannot cover all currently unallocated students. Keep enrollment open and require a term allocation for marks.
- [x] Start hosted checkout and show the verified payment status after return.
- [x] Verify signed webhooks and process payment retries idempotently.
- [x] Convert verified payments into school credit grants exactly once. Provide operator recovery through payment verification.
- [x] Provide school billing history with printable and downloadable invoices and receipts.
- [x] Track failed, pending, duplicate, reversed, refunded, and disputed payments. An operator reviews refunds only for verified funds that cannot be fulfilled after recovery.
- [x] Provide audited platform reconciliation and manual credit grants. Record provider reversals without changing the school credit balance.
- [x] Keep payment data out of application logs and collect card details through Paystack.

**Done when:** A school can purchase the intended entitlement, see its billing record, receive the correct credits exactly once, and recover safely from provider retries or failures.

**Verification:** Paystack confirmed a ₦2,700 hosted sandbox payment, and Silica recorded one grant of three credits in a disposable school database. In a separate browser run using that confirmed payment, invoice and receipt downloads, signed event replay, tenant isolation, student allocation, and operator verification all passed. Configure a public HTTPS webhook and complete the live setup before taking real payments. See [Billing and Paystack](README.md#billing-and-paystack).

---

## Module 6 — Student access and communications

**Goal:** Complete result delivery beyond the existing parent portal.

- [x] Add the student result portal using school-scoped student accounts.
- [x] Improve parent views for multiple children, terms, publication versions, and printable reports.
- [x] Notify eligible parents and students when a printable report card is issued or reissued.
- [x] Use the existing email outbox and delivery-event handling for notifications.
- [x] Add safe resend/status behavior without exposing whether unrelated accounts exist.
- [x] Use standard Silica wording and the configured sender, with the school name in each email.

**Done when:** Authorized parents and students can reliably discover and view newly published results without staff manually distributing links.

**Verification:** API and web builds and typechecks passed. Chrome verified student and parent sign-in, child switching, result history, versioned PDFs, and school-admin delivery status. Disposable PostgreSQL integration tests covered student activation, school and role isolation, issue-time notifications, delivery events, and audited resend. Live delivery through the configured Postmark sender remains to be verified. See the [report-card guide](docs/report-cards.md#family-access-and-report-card-email).

---

## Module 7 — Productivity and scale features

**Goal:** Make the product practical for larger schools after the core journeys are complete.

- [x] Import subject marks as drafts from reusable templates, with revision checks and row-level previews and errors.
- [x] Add reusable student roster templates and previewed, resumable imports.
- [x] Apply subjects to several existing classes with a preview and per-subject conflict guidance.
- [x] Add personal saved filters and an Operations dashboard for setup, credit allocations, review, and corrections.
- [x] Keep class-teacher report review in the browser and generate individual family PDFs on request from official versions.
- [x] Stream class CSV exports on request and clear structured import inputs when processed, cancelled, or expired.
- [x] Run confirmed imports through a PostgreSQL worker with progress, retry, cancellation, and failure visibility. Manage delivery and cancellation through the existing report-card notice outbox.

**Done when:** Large imports are understandable, resumable, tenant-safe, and leave the application responsive. The browser reads the source workbook and Silica stores the extracted records needed for academic work.

**Verification:** API and web builds and typechecks passed. The disposable PostgreSQL suite passed 21 tests, including a 1,000-row import with concurrent staff requests, worker interruption and retry, access revocation, cancellation, and expiration. Chrome verified both imports, class setup, the teacher’s report view, a parent’s on-demand PDF, saved filters, and CSV download. The local database has 41 migrations and matches the Prisma schema. See [bulk imports and school operations](README.md#bulk-imports-and-school-operations).

---

## Module 8 — Production operations and release readiness

**Goal:** Prove the system can be operated safely outside the development laptop.

- [ ] Choose and document the production topology for web, API, PostgreSQL, email, files, and optional workers.
- [ ] Configure HTTPS, stable tenant domains, trusted proxies, secrets, and WebAuthn origins.
- [ ] Complete Postmark domain authentication, webhook controls, and real delivery checks.
- [ ] Add production error monitoring, metrics, structured log collection, uptime checks, and alerts.
- [ ] Rehearse database migrations, backup creation, and full backup restoration.
- [ ] Define retention, incident response, access review, and key-rotation procedures.
- [ ] Run performance and concurrency checks on result entry, publication, report generation, and billing webhooks.
- [ ] Complete dependency, tenant-isolation, authorization, and secret-exposure reviews.
- [ ] Complete an independent penetration test and remediate its findings.

**Done when:** Every item in `AUTH_PRODUCTION_READINESS.md` has current evidence and the service can be restored, monitored, and secured by an operator other than its original developer.

---

## Module 9 — Pilot and launch gate

**Goal:** Validate the product with controlled real usage before a broad launch.

- [ ] Select a small pilot school and define support/rollback ownership.
- [ ] Import only approved pilot data and verify it with the school.
- [ ] Run one complete term setup, marking, correction, publication, printing, and parent/student access cycle.
- [ ] Reconcile credits, payments, emails, reports, audit events, and backups.
- [ ] Record usability problems and distinguish launch blockers from later enhancements.
- [ ] Fix launch blockers and repeat the affected acceptance paths.
- [ ] Obtain explicit product, security, and operational launch approval.

**Done when:** A real pilot completes the intended workflow with accepted records, recoverable operations, and no unresolved critical security or data-integrity issue.

## Ordered delivery summary

```text
Self-service school setup
→ complete correction/result lifecycle
→ report cards and exports
→ public onboarding and platform operations
→ billing and automatic credits
→ student access and notifications
→ scale/productivity features
→ production readiness
→ controlled pilot and launch
```

Do not interpret later-module ideas as permission to skip unfinished earlier dependencies. A module may be designed in advance, but implementation should follow this order unless a newly discovered security or data-integrity issue must take priority.
