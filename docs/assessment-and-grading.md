# Silica assessment and grading

Backend Module 4 lets school administrators define how marks are added up
and how the final total earns a grade. The school can use a term-wide default
and override either rule for a class, a subject, or a specific class and
subject. [Backend execution plan](../school-saas-backend-execution-plan.md#module-4--assessment--grading-configuration)

## The two schemes

| Scheme | What it controls | Example |
| --- | --- | --- |
| Assessment | Which components count and the maximum for each one. Each component has a key, a name, and a maximum. | CA 30, Midterm 20, Final Exam 50. The maximums add up to 100. |
| Grading | Grade labels, the minimum total for each grade, and the pass mark. | A starts at 70, B at 60, C at 50, F at 0, and the pass mark is 50. |

Schools choose their own assessment names. A midterm exam can be a component
within a term. Use at most two decimal places for marks, maximums, and grade
cutoffs. Cutoffs are inclusive, so `70.00` earns an A in the example and
`69.99` earns a B. The lowest band starts at zero so every valid total has a
grade. The pass mark determines the pass status.
[Scheme validation](../apps/api/src/modules/academic/grading/academic-grading.schema.ts)

## Set up a term

These paths are relative to `/api/v1/academic` on the school's hostname.
Use a school administrator session and its CSRF proof for writes.
[Academic route entry point](../apps/api/src/modules/academic/academic.routes.ts)

1. Create a draft with `POST /assessment-schemes` or `POST /grading-schemes`.
   Supply a `name` and either `components` or `bands` plus `passMark`. Each
   assessment component takes `key`, `name`, and `maximum`. Each grade band
   takes `label` and `minimum`. The list and detail endpoints use `GET`, and
   `PUT /assessment-schemes/:id` or `PUT /grading-schemes/:id` replaces a
   draft's definition.
2. Publish with `POST /assessment-schemes/:id/publish` or
   `POST /grading-schemes/:id/publish` and an empty JSON object. The published
   scheme keeps its definition and UUID. Create a new draft to revise the
   rules, then publish it to get a new version.
3. Set defaults with `PUT /terms/:termId/grading-configuration`. Send both
   published scheme IDs as `assessmentSchemeId` and `gradingSchemeId`. To
   set an override, also pass `classId`, `subjectId`, or both. A `null` scheme
   ID means that rule inherits from a broader scope. An override with both
   scheme IDs set to `null` is removed. The school default requires both IDs.
   A class-and-subject override requires that the class offers that subject
   in the term.
4. Use `GET /terms/:termId/grading-configuration` to list settings. To see
   exactly which rules apply, call
   `GET /terms/:termId/grading-configuration/effective` with `classId` and
   `subjectId` as query parameters for an existing offering.

Configuration can change in draft and active terms. A closed term's
configuration stays available for reading and previewing.
[Grading API routes](../apps/api/src/modules/academic/grading/academic-grading.routes.ts)

## How overrides and previews work

The API resolves assessment and grading separately. It checks the class
and subject combination first, then the subject, then the class, then the
school default. The response shows each selected version ID and its source.

For example, JSS 1A uses a grading scheme where A starts at 80 and B starts
at 60. The school configures Art to use Practical Work 60 and Exam 40, with
no grading override for Art. For Art in JSS 1A, the assessment comes from the
subject override and the grading comes from the class override.

Use `POST /terms/:termId/grading-preview` with the offering's `classId` and
`subjectId` and a `scores` array. Each entry has a `componentKey` and a
`score`. With `43.25` for practical work and `26.75` for the exam, the total
is `70.00` and the grade is B in this example. The response contains the
rules, total, grade, and pass status. A missing score returns `INCOMPLETE`
and lists the missing component keys. An entered zero is a valid score.
[Rule resolution service](../apps/api/src/modules/academic/grading/academic-grading.service.ts) ·
[Result calculator](../apps/api/src/modules/academic/grading/calculate-academic-result.ts)

## How result entry uses these rules

The grading preview calculates without storing student marks. The result
entry API uses the same calculator and pins the resolved scheme versions
for an offering when its first result is saved. Later changes to defaults
apply to offerings that still need to pin their rules.

Score entry requires a current subject teaching assignment, current
enrollment, an active term, and an activated credit for that student and
term. The first score save spends the credit. A mid-term transfer keeps the
source results and copies scores for component keys with matching maximums
when the destination offers the same subject. The destination calculates
the draft using its own rules. [Result entry execution plan](../school-saas-backend-execution-plan.md#module-5--result-entry-vertical-slice)

## Local verification

The unit tests exercise exact decimal totals, grade boundaries, invalid
schemes, and missing versus zero scores. The integration tests exercise the
API's draft and publication flow, rule precedence, and school isolation.
[Calculator tests](../apps/api/src/modules/academic/grading/calculate-academic-result.test.ts) ·
[Academic integration tests](../apps/api/src/modules/academic/academic-structure.integration.test.ts)

With the local test database configured and migrated, run these commands
from the repository root.

```sh
pnpm test:api src/modules/academic/grading/calculate-academic-result.test.ts
pnpm test:integration:api src/modules/academic/academic-structure.integration.test.ts
```
