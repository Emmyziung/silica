# Multi-Tenant School Results SaaS - Backend Project Plan

> **Status note — 14 December 2026:** The core backend described here is built, and `apps/web` now contains staff and parent portals. This file remains the backend architecture authority. Current implementation status is in `docs/project-status.md`; remaining product work follows `school-saas-product-execution-plan.md`.

## 1. Project Goal

Build a multi-tenant SaaS platform for schools to manage academic results. Each school acts as an isolated tenant and should be able to manage its own users, students, classes, subjects, academic sessions, terms, assessments, scores, grading rules, approvals, and published results without exposing data to any other school.

The initial focus is the backend. The frontend will later consume this backend through a clean HTTP API.

## 2. Core Backend Stack

- **TypeScript** - primary backend language.
- **Node.js** - backend runtime.
- **Express.js** - HTTP/API framework only; it should not contain the application's core business logic.
- **PostgreSQL** - main relational database.
- **Prisma or Drizzle** - ORM/query layer and migrations. Pick one and use it consistently.
- **Zod** - request/input validation.
- **Pino** - structured logging.
- **Vitest or Jest** - unit and integration testing.
- **Docker** - local development and reproducible services.

Optional later additions:

- Redis - caching, rate limiting, temporary state.
- BullMQ - background jobs such as bulk imports, report generation, emails, and exports.
- S3-compatible object storage - logos, uploaded files, generated report cards, and similar assets.
- Sentry - production exception monitoring.

## 3. Repository Structure

Use a monorepo layout so the backend and future frontend live inside one project.

```text
school-saas/
├── apps/
│   ├── api/                 # Express backend
│   └── web/                 # Next.js frontend, added/expanded later
│
├── packages/
│   ├── shared/              # shared TS types/constants
│   ├── validation/          # reusable Zod schemas if shared with frontend
│   └── database/            # optional shared DB package
│
├── package.json
├── pnpm-workspace.yaml
├── .gitignore
└── README.md
```

For now, most work happens in `apps/api`.

## 4. Express Architectural Rule

The most important convention is:

> Express should know about the application, but the application should not know about Express.

Express is the transport layer. It receives HTTP requests, runs middleware, invokes application logic, and sends HTTP responses.

Do **not** put the entire application inside route handlers.

Bad pattern:

```ts
router.post('/results', async (req, res) => {
  // validate request
  // query students
  // check teacher permissions
  // check tenant
  // check active term
  // calculate grades
  // save result
  // write audit log
  // publish notification
  // return response
});
```

Preferred pattern:

```text
HTTP Request
    ↓
Middleware
    ↓
Controller
    ↓
Application Service
    ↓
Domain Logic / Repositories
    ↓
Database
```

Each layer has a specific responsibility.

## 5. Backend Folder Convention

Prefer organizing by business module instead of placing hundreds of unrelated controllers or services into global folders.

```text
apps/api/src/
├── app.ts
├── server.ts
│
├── config/
│   ├── env.ts
│   └── constants.ts
│
├── middleware/
│   ├── authenticate.ts
│   ├── resolve-tenant.ts
│   ├── require-role.ts
│   ├── request-id.ts
│   └── error-handler.ts
│
├── modules/
│   ├── auth/
│   │   ├── auth.routes.ts
│   │   ├── auth.controller.ts
│   │   ├── auth.service.ts
│   │   ├── auth.repository.ts
│   │   └── auth.schema.ts
│   │
│   ├── schools/
│   ├── users/
│   ├── teachers/
│   ├── students/
│   ├── classes/
│   ├── subjects/
│   ├── academic-sessions/
│   ├── terms/
│   ├── enrollments/
│   ├── assessments/
│   ├── grading/
│   ├── results/
│   └── audit/
│
├── infrastructure/
│   ├── database/
│   ├── storage/
│   ├── email/
│   └── queue/
│
├── shared/
│   ├── errors/
│   ├── types/
│   ├── utils/
│   └── validation/
│
└── tests/
```

A typical module should look like:

```text
modules/results/
├── result.routes.ts
├── result.controller.ts
├── result.service.ts
├── result.repository.ts
├── result.schema.ts
├── result.types.ts
└── result.domain.ts
```

Not every module must have every file. Avoid creating empty abstraction layers just for appearance.

## 6. Responsibility of Each Layer

### Routes

Routes define endpoints and compose middleware.

```ts
router.post(
  '/results',
  authenticate,
  requireRole('teacher'),
  createResultController
);
```

Routes should not contain business logic.

### Middleware

Middleware handles request-wide or cross-cutting HTTP concerns such as:

- authentication
- tenant resolution
- role checks
- request IDs
- rate limiting
- logging
- parsing

Do not convert complex business workflows into long middleware chains.

### Controllers

Controllers translate HTTP requests into application calls and application results into HTTP responses.

Controllers may read:

- `req.body`
- `req.params`
- `req.query`
- authenticated user context
- resolved tenant context

They should pass ordinary TypeScript values to services.

Example:

```ts
export async function createResultController(req, res) {
  const result = await resultService.create({
    tenantId: req.tenant.id,
    actorId: req.user.id,
    studentId: req.body.studentId,
    subjectId: req.body.subjectId,
    termId: req.body.termId,
    scores: req.body.scores,
  });

  return res.status(201).json(result);
}
```

### Services

Services contain application use cases and business workflows.

Examples:

- create a student
- enroll a student in a class
- assign a teacher to a subject
- record a result
- submit results for review
- approve results
- publish term results

Services should not accept Express `Request` or `Response` objects.

### Domain Logic

Domain functions contain pure or mostly pure business rules where practical.

Examples:

- calculate weighted score
- determine grade
- determine pass/fail
- calculate averages
- validate allowed score ranges
- calculate positions if the product supports ranking

Pure functions are preferable because they are easy to test.

### Repositories

Repositories perform persistence operations.

Example:

```ts
studentRepository.findById({ tenantId, studentId });
```

The repository should internally ensure tenant scoping.

Services should express *what* data they need; repositories handle *how* the data is fetched or persisted.

## 7. Multi-Tenancy Rules

Multi-tenancy is a first-class architectural requirement, not an afterthought.

The initial tenancy model should be a shared PostgreSQL database with a `tenant_id` or `school_id` column on all tenant-owned records.

Examples of tenant-owned entities:

- users
- teachers
- students
- classes
- subjects
- sessions
- terms
- assessments
- results
- grading schemes
- audit logs

Every relevant query must be tenant-scoped.

Unsafe:

```ts
await db.student.findUnique({
  where: { id: studentId }
});
```

Preferred:

```ts
await studentRepository.findById({
  tenantId,
  studentId
});
```

Internally:

```ts
await db.student.findFirst({
  where: {
    id: studentId,
    tenantId,
  },
});
```

### Important tenancy invariants

1. A user belongs to a tenant unless explicitly modeled as a platform-level administrator.
2. A student must never be readable or writable from another tenant.
3. IDs alone must never be treated as authorization.
4. Tenant identity must come from trusted server-side context, not arbitrary request body values.
5. Never trust a client-provided `tenantId` for authorization.
6. Repository methods for tenant-owned entities should normally require `tenantId`.
7. Composite unique indexes should include `tenantId` where uniqueness is tenant-specific.

Example:

```text
UNIQUE (tenant_id, student_admission_number)
```

instead of globally forcing every school to use unique admission numbers.

## 8. Tenant Resolution

The application may eventually support school subdomains such as:

```text
greenfield.example.com
brightfuture.example.com
```

Tenant resolution should occur early in the request lifecycle.

Conceptual flow:

```text
Request
  ↓
Resolve hostname/subdomain
  ↓
Look up school
  ↓
Attach trusted tenant context to request
  ↓
Authenticate user
  ↓
Verify user belongs to tenant
```

For local development, tenant resolution can initially use a header or route convention, but production tenant identity should be controlled and validated server-side.

## 9. Authentication and Authorization

Authentication answers:

> Who is this user?

Authorization answers:

> Is this user allowed to perform this operation?

Expected roles may include:

- `platform_admin`
- `school_admin`
- `teacher`
- `student`
- `parent` later if required

Avoid relying only on roles for complex operations.

For example, being a `teacher` should not automatically mean the teacher can edit every result in the school.

A result entry operation may additionally require:

- same tenant
- assigned class
- assigned subject
- active academic term
- result not locked
- teacher assignment still active

This belongs in the service/business layer.

## 10. Validation Flow

Use Zod at the application boundary.

Example:

```ts
const createResultSchema = z.object({
  studentId: z.string().uuid(),
  subjectId: z.string().uuid(),
  termId: z.string().uuid(),
  scores: z.record(z.string(), z.number()),
});
```

Flow:

```text
HTTP body
   ↓
Zod validation
   ↓
Controller
   ↓
Service/business validation
```

Zod validates structure and basic constraints.

Business rules remain in the service/domain layer.

For example, Zod can verify that `examScore` is a number. The service determines whether that school's exam component is out of 60, 70, or 100.

## 11. Primary Domain Model

The first version will likely require these entities.

### School / Tenant

Represents one customer organization.

Possible fields:

- id
- name
- slug/subdomain
- status
- timezone
- createdAt
- updatedAt

### User

Represents an account that can authenticate.

Possible fields:

- id
- tenantId
- email
- passwordHash
- role
- status
- lastLoginAt

### Teacher

Teacher-specific profile associated with a user where appropriate.

### Student

Possible fields:

- id
- tenantId
- admissionNumber
- firstName
- lastName
- gender if required
- dateOfBirth if required
- status

Avoid putting current class directly on the student as the only historical source. Use enrollments.

### Academic Session

Examples:

```text
2026/2027
2027/2028
```

### Term

Examples:

- First Term
- Second Term
- Third Term

A term belongs to an academic session and tenant.

Useful states may include:

```text
DRAFT
ACTIVE
CLOSED
```

### Class

Represents a class/group such as JSS 1A, Grade 4, SS2 Science, etc.

### Enrollment

Connects a student to a class for a particular academic session/term as required by the data model.

This preserves history when students move between classes.

### Subject

Tenant-defined academic subject.

### Teacher Assignment

Connects a teacher to a class and subject for a period.

### Assessment Configuration

Defines components such as:

```text
CA1        10
CA2        10
Assignment 10
Exam       70
Total     100
```

Another school may use:

```text
Continuous Assessment 40
Exam                  60
```

Therefore, do not hardcode assessment weighting globally.

### Grading Scheme

Example:

```text
70-100  A
60-69   B
50-59   C
40-49   D
0-39    F
```

This should be configurable per tenant and possibly per academic level if future requirements demand it.

### Result

A result should represent the student's academic performance for a subject, term, and relevant enrollment context.

### Audit Log

Records important mutations.

Example:

```text
Teacher A changed Mathematics exam score
72 → 78
Student: Jane Doe
Term: First Term
```

Auditability is especially important after results have been submitted or approved.

## 12. Result Lifecycle

Do not model results as simply editable forever.

A recommended lifecycle is:

```text
DRAFT
  ↓
SUBMITTED
  ↓
REVIEWED / APPROVED
  ↓
PUBLISHED
```

Exact state names can evolve, but the concept should exist from the beginning.

### Draft

Teacher can enter and modify scores while permitted.

### Submitted

Teacher indicates the result is ready for review. Editing may be restricted.

### Approved

Authorized school administrator/reviewer approves the results.

### Published

Students/parents are allowed to see the result.

Transitions must be controlled by business rules rather than allowing clients to arbitrarily write a `status` field.

Bad:

```http
PATCH /result/123
{
  "status": "PUBLISHED"
}
```

Preferred:

```http
POST /results/123/submit
POST /results/123/approve
POST /results/123/publish
```

Each endpoint represents an explicit business action and can enforce its own rules.

## 13. Core Result Entry Flow

The backend should eventually support a flow similar to:

```text
Teacher authenticates
        ↓
Tenant is resolved
        ↓
Teacher selects assigned class
        ↓
Teacher selects assigned subject
        ↓
Teacher selects active term
        ↓
Students enrolled in class are retrieved
        ↓
Teacher submits assessment scores
        ↓
Server validates teacher assignment
        ↓
Server validates term is open
        ↓
Server validates student enrollment
        ↓
Server loads tenant grading configuration
        ↓
Server calculates totals/grades
        ↓
Server writes results
        ↓
Server records audit event
        ↓
Response returned
```

Never trust totals or final grades calculated by the frontend as authoritative.

The frontend may calculate them for display, but the backend must calculate and validate the official values.

## 14. Result Calculation Convention

Keep grading calculations separate from HTTP and database concerns.

Example:

```ts
const calculated = calculateResult({
  scores,
  assessmentScheme,
  gradingScheme,
});
```

This may return:

```ts
{
  total: 84,
  grade: 'A',
  passed: true,
}
```

The calculation function should be deterministic and heavily unit tested.

Do not bury grading rules inside controllers or ORM callbacks.

## 15. Student Enrollment Flow

A recommended flow:

```text
School admin creates/imports student
        ↓
Student profile created
        ↓
Admin enrolls student in class for session
        ↓
Enrollment record created
        ↓
Result operations reference enrollment context
```

This allows the application to answer historical questions correctly, such as:

> Which class was this student in during the 2026/2027 session?

## 16. Teacher Assignment Flow

Recommended model:

```text
Teacher exists
    ↓
School admin assigns teacher
    ↓
Class + Subject + Session/Term context
    ↓
TeacherAssignment created
```

Then result-entry authorization checks that assignment instead of merely checking that the user has the role `teacher`.

## 17. Academic Period Flow

A school should be able to create:

```text
Academic Session: 2026/2027
    ├── First Term
    ├── Second Term
    └── Third Term
```

Only permitted periods should accept result writes.

Avoid deleting completed academic periods. Historical academic data should normally be immutable or archived rather than destroyed.

## 18. Error Handling Convention

Use centralized application errors and one Express error handler.

Example errors:

```text
StudentNotFoundError
TeacherNotAssignedError
TermClosedError
ResultAlreadyApprovedError
UnauthorizedError
ForbiddenError
ValidationError
```

Services should throw meaningful application errors.

The HTTP error middleware translates those into consistent API responses.

Example response:

```json
{
  "error": {
    "code": "TERM_CLOSED",
    "message": "Results cannot be edited because this term is closed."
  }
}
```

Do not scatter arbitrary response shapes across controllers.

## 19. API Response Convention

Pick one consistent style and keep it throughout the project.

Example success:

```json
{
  "data": {
    "id": "result_123",
    "total": 84,
    "grade": "A"
  }
}
```

Example failure:

```json
{
  "error": {
    "code": "TEACHER_NOT_ASSIGNED",
    "message": "You are not assigned to teach this subject for this class."
  }
}
```

For lists:

```json
{
  "data": [...],
  "meta": {
    "page": 1,
    "pageSize": 25,
    "total": 240
  }
}
```

## 20. Database Transaction Rules

Use database transactions when one business operation must succeed or fail as a unit.

For example, bulk result entry may require:

```text
validate all rows
    ↓
write result records
    ↓
write audit records
    ↓
commit
```

If an unexpected persistence failure occurs midway, avoid leaving the operation partially applied unless partial success is explicitly part of the product design.

## 21. Audit Logging

Audit logs should be generated by the backend for sensitive operations such as:

- result created
- score changed
- result submitted
- result approved
- result published
- result reopened
- student removed/deactivated
- teacher assignment changed
- grading scheme changed

Useful fields:

```text
id
tenantId
actorId
action
entityType
entityId
before
changes/after
requestId
createdAt
```

Avoid allowing clients to directly create trusted audit entries.

## 22. Deletion Strategy

Be conservative with deleting academic data.

Prefer status changes or soft deletion for important records where appropriate.

Examples:

```text
student.status = INACTIVE
teacher.status = INACTIVE
subject.archivedAt = ...
```

Results, published records, audit history, and historical enrollment information should generally not be casually hard-deleted.

## 23. Testing Strategy

Testing is especially important for result calculations and tenant isolation.

### Unit tests

Test pure business rules:

- grading boundaries
- weighted assessment calculations
- pass/fail logic
- allowed state transitions

Example:

```ts
expect(determineGrade(70, scheme)).toBe('A');
expect(determineGrade(69, scheme)).toBe('B');
```

### Service tests

Test use cases such as:

- teacher can enter result for assigned subject
- teacher cannot grade unassigned class
- result cannot be edited after approval
- closed term rejects result writes

### Integration tests

Test API + database behavior.

Most importantly, create explicit tenant-isolation tests:

```text
School A creates Student A
School B authenticates
School B requests Student A by ID
Expected: not accessible
```

This should be tested across all critical tenant-owned resources.

## 24. Logging and Request IDs

Every incoming request should receive or propagate a request ID.

Structured logs should make it possible to trace a failure through the backend without logging sensitive academic or authentication data unnecessarily.

Example log fields:

```text
requestId
tenantId
userId
method
path
statusCode
duration
```

Never log passwords, password hashes, raw auth tokens, or entire sensitive payloads by default.

## 25. Security Baseline

The mandatory project-specific security companion is `school-saas-security-standard.md`. It translates the current OWASP Top 10, ASVS, API Security Top 10, and relevant cheat sheets into implementation and verification rules for this system. This section is a summary; the companion standard governs detailed security decisions.

At minimum:

- hash passwords with a modern password hashing algorithm
- use secure cookies or properly designed token handling
- validate all input
- use parameterized ORM/database queries
- enforce tenant isolation server-side
- implement authorization at the use-case level
- rate-limit sensitive endpoints
- configure CORS intentionally
- keep secrets in environment variables
- do not expose stack traces in production API responses
- maintain audit logs for privileged changes
- use HTTPS in production

## 26. Initial Backend Development Order

Do not attempt to build the entire product before validating vertical slices.

Recommended sequence:

### Phase 1 - Foundation

1. Initialize monorepo.
2. Initialize Express + TypeScript API.
3. Add environment validation.
4. Add PostgreSQL and ORM.
5. Add request logging and centralized error handling.
6. Create tenant/school model.
7. Create user model and authentication.
8. Implement tenant resolution and tenant-aware request context.
9. Add roles and basic authorization.

### Phase 2 - Academic Structure

1. Academic sessions.
2. Terms.
3. Classes.
4. Subjects.
5. Teachers.
6. Teacher assignments.
7. Students.
8. Student enrollments.

### Phase 3 - Results Configuration

1. Assessment schemes.
2. Grading schemes.
3. Validation of score limits.
4. Pure result-calculation domain functions.
5. Unit tests for grading/calculation.

### Phase 4 - First Complete Results Workflow

Implement this complete backend path before expanding broadly:

```text
Create school
  ↓
Create school admin
  ↓
Create teacher
  ↓
Create academic session + active term
  ↓
Create class + subject
  ↓
Assign teacher
  ↓
Create student
  ↓
Enroll student
  ↓
Configure grading/assessment scheme
  ↓
Teacher enters scores
  ↓
Backend calculates result
  ↓
Retrieve student result
```

Once this flow is fully tested, build the frontend for it or proceed to the next backend slice.

### Phase 5 - Result Workflow Controls

Add:

- draft results
- submit results
- approve results
- publish results
- locking/reopening policies
- audit history

### Phase 6 - Bulk Operations

Later:

- CSV student imports
- bulk score entry
- report-card generation
- exports
- background jobs

Do not optimize these prematurely.

## 27. What Codex Should Avoid

Codex should not:

- place significant business logic inside Express route handlers
- pass Express `req` or `res` objects into application services
- trust a tenant ID supplied in the request body
- perform tenant-owned DB queries without tenant scoping
- hardcode one global grading scheme
- hardcode assessment components such as `exam`, `ca1`, and `ca2` as permanent universal rules
- let clients directly set workflow states without controlled transitions
- calculate official grades exclusively on the frontend
- make every teacher able to modify every result merely because they have the `teacher` role
- hard-delete historical academic data casually
- introduce Redis, queues, microservices, or distributed architecture before they are actually needed
- create abstractions with no current purpose

## 28. Code Quality Conventions

Prefer:

- explicit names over clever abstractions
- small controllers
- cohesive services
- tenant-aware repositories
- pure functions for calculations
- strict TypeScript
- shared error types
- centralized configuration
- schema validation at boundaries
- database constraints in addition to application checks

Use comments to explain *why*, not to narrate obvious code.

## 29. Example End-to-End Request

A teacher submits scores.

```text
POST /api/results
        ↓
resolveTenant middleware
        ↓
authenticate middleware
        ↓
role middleware
        ↓
Zod request validation
        ↓
resultController.create()
        ↓
resultService.create()
        ↓
verify student belongs to tenant
        ↓
verify student enrollment
        ↓
verify teacher assignment
        ↓
verify term is active/open
        ↓
load tenant assessment scheme
        ↓
validate submitted component scores
        ↓
calculate official total and grade
        ↓
resultRepository.save()
        ↓
auditRepository.record()
        ↓
return application result
        ↓
controller sends HTTP 201
```

That flow represents the architectural style the rest of the backend should follow.

## 30. Initial Definition of Done

The backend foundation is considered reasonably workable when it can reliably demonstrate all of the following:

- multiple schools can be created
- school data is isolated between tenants
- school users can authenticate
- roles and tenant membership are enforced
- sessions and terms can be configured
- classes and subjects can be created
- teachers can be assigned to classes/subjects
- students can be created and enrolled
- assessment and grading schemes can be configured
- authorized teachers can submit scores
- backend calculates authoritative totals and grades
- unauthorized teachers cannot submit results
- one tenant cannot access another tenant's student/result data
- result records can be retrieved correctly
- critical business logic has automated tests
- errors use a consistent response format
- sensitive actions generate audit records

## 31. Guiding Principle

This project does not need to be overengineered, but it must preserve clean boundaries from the beginning.

The desired architecture is:

```text
Express = HTTP transport
Controllers = HTTP ↔ application translation
Services = use cases/business workflows
Domain functions = business rules/calculations
Repositories = persistence access
PostgreSQL = durable source of truth
```

If this convention is preserved, Express remains perfectly suitable even as the SaaS grows substantially.

---

## Codex Starting Instruction

Begin with **Phase 1 - Foundation**. Build the smallest clean backend that follows the architecture in this document. Do not jump ahead into frontend work, Redis, queues, report generation, or advanced infrastructure.

Before implementing result logic, establish:

1. TypeScript + Express project structure.
2. PostgreSQL ORM setup and migrations.
3. School/tenant model.
4. User/authentication model.
5. Tenant resolution.
6. Central error handling.
7. Zod validation pattern.
8. Tenant-safe repository convention.
9. Test infrastructure.

Then proceed through the phases in order, keeping each completed feature as a tested vertical slice.
