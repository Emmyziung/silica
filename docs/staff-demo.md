# Local staff demo

With local PostgreSQL running and the development database migrated, run `pnpm demo:staff` from the repository root. The command builds the API and sets up **Silica Staff Demo** (`silica-staff-demo`) and **Silica Staff Demo Two** (`silica-staff-demo-two`) in `silica_dev`. Rerunning it preserves existing accounts, scores, term dates, and the credit balance. [Local database setup](../README.md#prisma-and-migrations)

Start the API watcher and web dev server in separate terminals:

```sh
HOST=127.0.0.1 TENANT_APP_ORIGIN_TEMPLATE='http://{schoolSlug}.localhost:3001' pnpm dev:api:watch
pnpm --filter @school-saas/web dev
```

Open [the first staff portal](http://silica-staff-demo.localhost:3001/staff/sign-in) or [the second staff portal](http://silica-staff-demo-two.localhost:3001/staff/sign-in). The watcher builds the compiled API on startup and after backend source or Prisma schema changes. A failed build leaves the current API process running. Run database migrations explicitly when the schema changes. Stop an existing API process on port 3000 before starting the watcher.

Each school includes a school admin, a subject teacher, and a class teacher. Their generated passwords are in the Git-ignored `apps/api/.staff-demo-credentials.json`. On first sign-in, the admin scans the QR code or copies the setup key into an authenticator app, then verifies a six-digit code. Save the recovery phrases shown at the end of enrollment. Each phrase is one single-use code. Separate browser profiles or private windows let you walk through the roles on the same school hostname.

Both schools have an active term, a scheduled next term, and published grading rules. The first school uses JSS 1A Mathematics and the second uses JSS 2B English. Each starts with one allocated credit and one available credit. While signed in as admin, use **Students** to enroll another synthetic student and **Manage credits** to allocate the available credit. [Staff workspace guide](staff-workspace.md)

Set the score-entry cutoff on the **Results** page with time for a teacher to save marks and submit. Open the same student as the class teacher and sign off, then approve as the admin. After the cutoff, publish and open the official version. [Result lifecycle](result-lifecycle.md)

## Connecting the screens

- `GET /api/v1/auth/me` returns the current `userId`, `schoolId`, and `role` from the session cookie. Use it on page load or refresh.
- `GET /api/v1/academic/terms/active` returns the school’s active term for a teacher or school admin. It returns `data: null` when there is no active term.
- The development-only gateway forwards the staff endpoints to the loopback API. It derives the tenant from the school hostname and keeps browser `/api/v1` requests same-origin. Match the API origin template to the web port as shown above. [Tenant resolution and HTTP boundary](../README.md#tenant-resolution)
