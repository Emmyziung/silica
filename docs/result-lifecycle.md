# Silica result lifecycle

## Review and release

1. The school admin sets a teacher entry cutoff for the term. Assigned subject teachers enter scores and submit complete results. A teacher can still edit a submitted or approved result before the cutoff. A score change sends it back to review and clears any sign-off and approval.
2. The assigned class teacher signs off. The school defaults to this workflow across all terms. A school admin can switch to direct admin approval at any time. Each submission keeps the setting it started with until an admin returns the result to draft and the teacher submits again.
3. A school admin approves the result and can publish it after the entry cutoff. The next term must be on the school calendar before the first result is published. Term closure checks for current results awaiting their first approval or publication.

All scores keep using the offering's pinned assessment and grading rules. The student's original term credit also covers any later corrections.

## Corrections

Before publication, a school admin can return a result to draft with a reason. After the normal cutoff, the admin can also open a case for an unfinished draft or a missing result. The request applies to one student and one subject offering. The assigned subject teacher can then finish and resubmit it.

After publication, the same action opens a working copy. The last official version stays available until the correction is approved and published as a new version. The correction deadline is fixed when the first result for the term is published. It falls at midnight at the start of day eight of the next scheduled term, in the school's timezone. Corrections can continue after the original term closes. If a case reaches the deadline unfinished, its last official version remains in force.

A mid-term transfer keeps the source result and creates a fresh draft from compatible scores. If the source has a published version, the transfer uses those published scores. A correction to the old enrollment changes only its own publication history.

## API

These paths are relative to `/api/v1/academic/result-entry` on the school's hostname. Mutations use the authenticated session's CSRF proof.

| Endpoint | Use |
| --- | --- |
| `GET /review-policy`, `PUT /review-policy` | Read or update the school-wide setting with `{ "classReviewRequired": true }` or `false`. |
| `GET /terms/:termId/lifecycle`, `PUT /terms/:termId/lifecycle` | Read the deadlines. A school admin can set a future `teacherEntryClosesAt` using an ISO timestamp with a timezone offset before the regular window closes. |
| `GET /terms/:termId/queue` | List school or assigned results. Filter by `status` or use `kind=corrections` to see correction cases, including late-entry requests with no result yet. Both views support pagination. |
| `POST /terms/:termId/offerings/:offeringId/results/:enrollmentId/:action` | Run `submit`, `sign-off`, `approve`, or `publish` with `{ "revision": 3 }` using the current revision. |
| `POST …/results/:enrollmentId/request-correction` | Send the current revision and a `reason`. Use revision `0` when a result is missing. |
| `GET …/results/:enrollmentId/publications` | Read the immutable publication history, newest first. A result's `status` describes the working copy, and `officialPublication` identifies the currently published version. |

Run `bash scripts/test-result-entry.sh` for the paid entry and lifecycle HTTP workflows on disposable local PostgreSQL. The checks use the real tenant runtime roles and cover the correction deadline, transfer behavior, and concurrent publication.
