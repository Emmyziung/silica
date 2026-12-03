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

Staff and parent pages use Server Components to fetch their initial data. Forms call Next.js Server Actions, which use the same Express API and session cookies. Chrome’s network panel shows Next.js navigation and form requests. Express requests run on the server.

The web server defaults to `SILICA_API_ORIGIN=http://127.0.0.1:3000` and `TENANT_APP_ORIGIN_TEMPLATE=http://{schoolSlug}.localhost:3001`. When changing the web port, set the same tenant origin template in both the API and web terminals. These are server environment variables.

For an HTTPS deployment, configure the web server with the tenant origin template, the private Express origin, and `SILICA_TRUST_INGRESS=1`. The HTTPS ingress must be the only path to Next.js, preserve the public `Host`, and overwrite forwarded headers with the verified client IP and HTTPS protocol. Restrict Express ingress to Next.js and configure Express’s `TRUSTED_PROXY_IPS` with the Next.js connection addresses. Keep personalized page and Flight responses out of shared caches.
