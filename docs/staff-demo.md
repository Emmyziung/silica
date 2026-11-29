# Local staff demo

With local PostgreSQL running and the development database migrated, run `pnpm demo:staff` from the repository root. The command builds the API and sets up **Silica Staff Demo** (`silica-staff-demo`) in `silica_dev`. Rerunning it preserves existing demo accounts, scores, and term dates. [Local database setup](../README.md#prisma-and-migrations)

Start the compiled API locally with `HOST=127.0.0.1 pnpm --filter @school-saas/api start`. This works on Big Sur, where the current `tsx` development runner requires a newer macOS release.

The demo includes a school admin, a subject teacher, and a class teacher. Their generated passwords are in the Git-ignored `apps/api/.staff-demo-credentials.json`. The school admin completes MFA enrollment on first sign-in. The seed creates an active term, schedules the next term, and sets up JSS 1A Mathematics with both teaching assignments, published grading rules, and one enrolled student with an allocated credit.

The school admin sets the teacher entry cutoff when the walkthrough starts. Set it for after the teacher has time to enter and submit marks. The publication action becomes available after the cutoff and after sign-off and approval. [Result lifecycle](result-lifecycle.md)

## Connecting the screens

- `GET /api/v1/auth/me` returns the current `userId`, `schoolId`, and `role` from the session cookie. Use it on page load or refresh.
- `GET /api/v1/academic/terms/active` returns the school’s active term for a teacher or school admin. It returns `data: null` when there is no active term.
- Keep browser `/api/v1` requests on the school frontend’s origin. Configure the local proxy and match that origin to `TENANT_APP_ORIGIN_TEMPLATE` in the existing API environment before connecting sign-in. [Tenant resolution and HTTP boundary](../README.md#tenant-resolution)
