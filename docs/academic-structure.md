# Silica academic structure

Backend Module 3 gives school administrators the tools to set up an academic
term, staff its classes, and enroll students. This guide explains how those
records fit together, how to use the API, and where to find the implementation.
[Backend execution plan](../school-saas-backend-execution-plan.md#module-3--academic-structure)

## What Module 3 provides

| Area | What the school administrator can do |
| --- | --- |
| Academic sessions | Create and edit a named, dated school year such as `2026/2027`. The session must contain the dates of its existing terms. |
| Terms | Create a dated term inside a session. A term moves from `DRAFT` to `ACTIVE` to `CLOSED`. Each school can have one active term. Draft and active terms accept staffing and enrollment changes. Closed terms retain their history. |
| Classes | Create, rename, and archive classes such as `JSS 1A`. Archived classes remain available for historical lookup. |
| Subjects | Create, rename, and archive subjects such as Mathematics. A term offering identifies a subject taught to a particular class. |
| Staff profiles | Link a staff profile to a teacher or school administrator account in the same school. The profile adds a display name for academic work. |
| Teaching assignments | Assign one class teacher to oversee a class and one subject teacher per class-subject offering in a term. Staff can teach multiple subjects across multiple classes. The same person can be both a class teacher and a subject teacher. |
| Student profiles | Create a student record with a first name, last name, and school-issued admission number. Link an existing student login later if needed. |
| Enrollments | Give each student one current class placement per term. A transfer closes the old placement and creates a new one in the same transaction. |

The API records who started and ended assignments and enrollments, along with
their timestamps. Replacing a subject teacher keeps the subject offering and
its prior assignment. Archiving keeps existing term references. New offerings,
class-teacher assignments, and placements use unarchived catalog entries.
[Academic schema](../apps/api/prisma/schema.prisma) ·
[Assignment service](../apps/api/src/modules/academic/assignments/academic-assignment.service.ts) ·
[Enrollment service](../apps/api/src/modules/academic/enrollments/academic-enrollment.service.ts)

## How the IDs work

PostgreSQL generates UUIDs automatically for academic records. The API returns
them as strings, such as `550e8400-e29b-41d4-a716-446655440000`.

| Value | Meaning |
| --- | --- |
| `studentId` | The internal UUID of the student's academic profile. It stays the same when the student changes classes or receives a login. |
| `userId` | The UUID of the student's login account. A student profile can have a `null` login ID. A linked account must belong to the same school and have the student role. |
| `admissionNumber` | A value the school supplies, such as `ST-001`. It must be unique within that school. |
| Enrollment `id` | The UUID of one class placement. A transfer produces a new enrollment ID and retains the old one in the term history. |

## Example of setting up a term

The following paths are relative to `/api/v1/academic`. Use the school's
hostname and a school administrator session. The API checks the existing
session-bound CSRF token on writes.
[Academic route entry point](../apps/api/src/modules/academic/academic.routes.ts) ·
[Authentication guide](authentication.md#4-login-sessions-and-browser-requests)

1. Create `2026/2027` with `POST /sessions`, passing `name`, `startsOn`, and
   `endsOn`. Create `First Term` with `POST /terms`, using those same fields
   plus the returned `academicSessionId`. The term starts in `DRAFT`.
2. Create `JSS 1A` and `JSS 1B` with `POST /classes`, and Mathematics with
   `POST /subjects`. Each request takes `name`. Register a staff profile for
   Mrs. Ade with `POST /staff`, passing her existing `userId` and `displayName`.
3. Add Mrs. Ade as the class teacher for JSS 1A with
   `POST /terms/:termId/class-teachers`, passing `classId` and `staffId`.
   Use `POST /terms/:termId/subject-offerings` with `classId`, `subjectId`, and
   `staffId` to assign her Mathematics for the same class.
4. Create Jane Doe with `POST /students`, passing `firstName`, `lastName`,
   and `admissionNumber`. Enroll her with `POST /terms/:termId/enrollments`,
   passing her `studentId` and the ID of JSS 1A. Open the term with
   `POST /terms/:termId/activate` and an empty JSON body.
5. If Jane moves to JSS 1B, call
   `POST /terms/:termId/enrollments/:id/transfer` with the new `classId`.
   `GET /terms/:termId/enrollments?studentId=<studentId>` shows both
   placements. If she later receives a login, use `PATCH /students/:id` with
   its `userId` to link it to her existing student record.
6. If another teacher takes over Mathematics, use
   `POST /terms/:termId/assignments/:id/replace` with the new `staffId`.
   Use the teaching assignment ID in the path. At the end of the term, call
   `POST /terms/:termId/close` with an empty JSON body.

[Period routes](../apps/api/src/modules/academic/periods/academic-period.routes.ts) ·
[Catalog routes](../apps/api/src/modules/academic/catalog/academic-catalog.routes.ts) ·
[Staff routes](../apps/api/src/modules/academic/staff/academic-staff.routes.ts) ·
[Assignment routes](../apps/api/src/modules/academic/assignments/academic-assignment.routes.ts) ·
[Student routes](../apps/api/src/modules/academic/students/academic-student.routes.ts) ·
[Enrollment routes](../apps/api/src/modules/academic/enrollments/academic-enrollment.routes.ts)

## Handoff to assessment, results, and billing

Module 4 will configure assessment and grading rules. A midterm exam is an
assessment within the existing term. The term's classes, assignments, and
student placements carry through.

**Agreed rule for Module 5.** Schools can set up rosters and enroll students.
Before saving scores or results, every result-writing path will check that the
school's payment covers the student for that term. The key is `schoolId`,
`studentId`, and `termId`. A class transfer creates a new enrollment ID and
keeps the same coverage. Linking a student login also leaves coverage intact.
This is a future billing rule. Module 3 currently permits roster setup and
enrollment without checking payment coverage.

Subject assignments will drive which scores a teacher can enter. The class
teacher assignment will drive who can review the full set of subject results
for students in that class before passing reports to higher authorities.
[Result-entry and lifecycle plans](../school-saas-backend-execution-plan.md#module-5--result-entry-vertical-slice)

## Where to verify it

The academic integration tests cover term transitions, class and subject
archiving, a school administrator holding both teaching assignments, teacher
replacement, student login linking, transfer history, and two-school
isolation. PostgreSQL constraints enforce the single current placement and
assignment rules when competing writes reach the database.
[Academic integration tests](../apps/api/src/modules/academic/academic-structure.integration.test.ts) ·
[Database role tests](../apps/api/src/infrastructure/database/database.integration.test.ts)

With the local test database configured and migrated, run the focused workflow
test from the repository root.

```sh
pnpm test:integration:api src/modules/academic/academic-structure.integration.test.ts
```
