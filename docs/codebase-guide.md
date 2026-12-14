# Finding your way around Silica’s code

Start in `apps/api/src`. If you’re looking for **where an API request goes**, open `app.ts`, then the feature’s route file. If you’re looking for **why Silica makes a decision**, follow the route into its service. Read the nearby tests to see real examples of request bodies, expected responses, and rejected actions. [API entry point](../apps/api/src/app.ts)

## The folders you’ll use most

| File or folder | What you’ll find there |
| --- | --- |
| `apps/api/src/server.ts` | Starts the process, connects to PostgreSQL, opens the HTTP port, and handles shutdown. The local dev command starts here. [Server entry point](../apps/api/src/server.ts) |
| `apps/api/src/app.ts` | Creates Express, installs shared middleware, and mounts routers under prefixes such as `/api/v1` and `/api/v1/platform`. Tests can also create the app from here. [Express app](../apps/api/src/app.ts) |
| `apps/api/src/modules/` | Feature code. `academic/` holds school records, credits, grading, and results. `auth/` holds sign-in, sessions, MFA, and recovery. `registration/`, `school-approvals/`, `schools/`, `tenant-users/`, and `email/` hold their respective features. [Modules](../apps/api/src/modules/) |
| `apps/api/src/middleware/` and `shared/` | Middleware handles common parts of a request, such as school resolution, request logging, and errors. Shared files define reusable errors, response formats, and small utilities. [Middleware](../apps/api/src/middleware/) · [Shared code](../apps/api/src/shared/) |
| `apps/api/src/config/` and `infrastructure/` | Configuration, PostgreSQL connections, database role checks, and logging setup. [Environment validation](../apps/api/src/config/env.ts) · [Database connections](../apps/api/src/infrastructure/database/client.ts) |
| `apps/api/prisma/` | `schema.prisma` describes tables and relationships as Prisma models. `migrations/` contains the SQL history, including PostgreSQL permissions, row-level security policies, and triggers. [Prisma schema](../apps/api/prisma/schema.prisma) · [Migrations](../apps/api/prisma/migrations/) |
| Root `package.json`, `apps/api/package.json`, and `scripts/` | The root commands delegate to the API package. Shell scripts cover local PostgreSQL setup and verification. [Root commands](../package.json) · [API commands](../apps/api/package.json) · [Scripts](../scripts/) |

Make source edits in `src/`. `apps/api/dist/` holds the JavaScript that TypeScript produces for Node. Imports may end in `.js` even when the file you open in `src/` is `.ts`, because the emitted JavaScript keeps those import paths. `src/generated/prisma/` is generated from the Prisma schema during a build. [TypeScript configuration](../apps/api/tsconfig.json) · [API build command](../apps/api/package.json)

## What the filenames tell you

| Suffix | Question it answers |
| --- | --- |
| `.routes.ts` | Which URL and HTTP method can I call, and what runs before the handler? |
| `.controller.ts` | How does the handler turn the HTTP request into a service call and send the response? Some academic routes keep the short handler in `.routes.ts`. |
| `.schema.ts` | What input shape does Zod accept? Open this when a request is rejected as invalid. |
| `.service.ts` | What business rules and permissions apply, and which operations happen together? |
| `.repository.ts` | Which database records are read or changed, and how are those queries scoped? |
| `.test.ts` and `.integration.test.ts` | What behavior is expected? Integration tests exercise multiple parts together, often through HTTP and PostgreSQL. A `.fixture.ts` file sets up reusable test data or clients. |

## Follow one request through the code

Take a teacher saving a mark. The browser sends a request like this, with the actual IDs, session cookie, and CSRF proof. The component key `exam` must exist in the offering’s assessment rules.

```http
PUT /api/v1/academic/result-entry/terms/:termId/offerings/:offeringId/results/:enrollmentId
```

```json
{
  "revision": 0,
  "scores": [{ "componentKey": "exam", "score": 75 }]
}
```

1. **Find the route.** `app.ts` mounts the school routes under `/api/v1` and runs the tenant resolver. The resolver identifies the school. `academic-result.routes.ts` applies session authentication and role checks for result entry and handles the `PUT`. [App wiring](../apps/api/src/app.ts#L155) · [Tenant resolver](../apps/api/src/middleware/resolve-tenant.ts#L58) · [Score write route](../apps/api/src/modules/academic/results/academic-result.routes.ts#L45)
2. **Check what came in.** The `PUT` checks CSRF and JSON, parses the route IDs and body with Zod, applies the result-write rate limit, and calls `saveAcademicResult`. The first save uses revision `0`. Subsequent writes use the revision returned by the API. [Request schema](../apps/api/src/modules/academic/results/academic-result.schema.ts) · [Target and revision schemas](../apps/api/src/modules/academic/results/academic-result-lifecycle.schema.ts)
3. **Read the business decisions in `saveAcademicResult`.** It loads the term, offering, enrollment, and current result. It checks the teacher’s assignment, the entry window, the student’s term credit, and the revision. The grading resolver picks the rules and the calculator works out the total, grade, and pass status. [Score service](../apps/api/src/modules/academic/results/academic-result.service.ts#L75) · [Result context](../apps/api/src/modules/academic/results/academic-result-context.ts#L18) · [Grade calculator](../apps/api/src/modules/academic/grading/calculate-academic-result.ts)
4. **Follow the write into PostgreSQL.** `withTenantTransaction` sets the school ID for the database transaction so PostgreSQL can enforce row-level security. The service pins the rules, marks the credit used, creates or updates the result through the repository, and records the audit event. Those writes commit together. The route returns the saved result inside `data`. [Tenant transaction](../apps/api/src/infrastructure/database/tenant-transaction.ts#L10) · [Result repository](../apps/api/src/modules/academic/results/academic-result.repository.ts#L119) · [Audit write](../apps/api/src/modules/academic/academic-audit.ts#L12)

### Try tracing something yourself

In VS Code, use **Cmd+P** and type `academic-result.routes.ts`. Find `router.put`, then put the cursor on `saveAcademicResult` and use **Go to Definition** (`F12`). From there, jump to `requireSubjectTeacher` to see whose assignment permits a write, or to `repository.create` to see which IDs get stored. The test gives you the same workflow in order. Look for `.send(...)` to see what the client submits and `.expect(...)` to see what the API should return. [Result workflow test](../apps/api/src/modules/academic/results/academic-result-workflow.integration.test.ts)

## Where to look when you have a question

| If you want to understand… | Start here |
| --- | --- |
| Sign-in, cookies, or why a session has expired | [Login routes](../apps/api/src/modules/auth/login/login.routes.ts) · [Session routes](../apps/api/src/modules/auth/sessions/session.routes.ts) · [Browser session test](../apps/api/src/modules/auth/authentication-http.integration.test.ts) |
| Term setup, classes, or student enrollment | [Academic router](../apps/api/src/modules/academic/academic.routes.ts) · [Academic setup test](../apps/api/src/modules/academic/academic-structure.integration.test.ts) |
| Grade rules and why a mark got a particular grade | [Grading service](../apps/api/src/modules/academic/grading/academic-grading.service.ts) · [Calculator unit tests](../apps/api/src/modules/academic/grading/calculate-academic-result.test.ts) |
| Submit, sign off, approve, publish, or correct a result | [Result lifecycle routes](../apps/api/src/modules/academic/results/academic-result-lifecycle.routes.ts) · [Lifecycle test](../apps/api/src/modules/academic/results/academic-result-lifecycle.integration.test.ts) |
| How the database keeps schools apart | [Tenant transaction](../apps/api/src/infrastructure/database/tenant-transaction.ts) · [School isolation tests](../apps/api/src/infrastructure/database/tenant-isolation.integration.test.ts) |
| Where an API error or request ID comes from | [Error handler](../apps/api/src/middleware/error-handler.ts) · [Request logger](../apps/api/src/middleware/request-logger.ts) · [Basic API tests](../apps/api/src/app.test.ts) |

## Run something small first

From the repository root, run the calculator tests to see a quick feature check. Then, with local PostgreSQL running, you can run the full result workflow on a temporary local test database. Use the full backend command when you want the complete checkpoint. [Setup and commands](../README.md) · [Backend verification guide](backend-hardening.md)

```sh
nvm use
pnpm test:api calculate-academic-result
bash scripts/test-result-entry.sh
pnpm verify:backend
```
