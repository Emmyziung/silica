# Silica result lifecycle

**Results** opens on the work queues. Filter subject results, student reports, or corrections by the selected term and available class, subject, and status options. Use **Class subjects** for rosters and entry settings. Closed terms are available in the term picker when the staff member has access.

## Review and release

1. The school admin sets a teacher entry cutoff. Subject teachers submit marks, and the assigned class teacher sees each submission as it arrives. **Send to admin** becomes available when every applicable subject has submitted complete marks. Explicitly excluded electives do not count.
2. Sending the completed report records the class teacher's review. Schools can switch to direct admin approval for new subject submissions. If any pending subject in the report was submitted under the class-review policy, the class teacher sends the report. School admins see complete reports once sent or ready under direct approval.
3. The admin approves the whole report or rejects it by selecting subjects and giving a reason. **Approve all** approves every ready report in the class as one transaction. Rejected reports are excluded until resubmitted. A change to marks or participation invalidates the reviewed version. Stale actions return a conflict.
4. Publication remains a separate action for each approved subject after the entry cutoff. The next term must be on the school calendar before the first publication. Term closure checks for results awaiting first approval or publication, including reports returned for correction.

All scores keep using the offering's pinned assessment and grading rules. The student's original term credit also covers any later corrections.

## Corrections

Rejecting a report returns only the selected subjects to draft. Their assigned teachers can see the reason and resubmit the marks during the permitted correction window. The assigned class teacher then sends the report again when class-teacher review applies. After the normal cutoff, an admin can also open a targeted late-entry case for an unfinished draft or missing result.

In **Results → Class subjects**, open a roster and select **Late-entry candidates**. Open the student result, enter a reason, and open the case. Staff can track the case in **Results → Corrections**. The result workspace shows the reason and deadline, and the official result stays visible during a published-result correction.

After publication, the same action opens a working copy. The last official version stays available until the correction is approved and published as a new version. The correction deadline is fixed when the first result for the term is published. It falls at midnight at the start of day eight of the next scheduled term, in the school's timezone. Corrections can continue after the original term closes. If a case reaches the deadline unfinished, its last official version remains in force.

Open **Publication history** on a published subject result to see the immutable versions and compare any two sets of component marks, totals, grades, and publication dates.

If a result or report changes before a save, approval, or rejection, load the latest record before submitting again. The marks editor keeps pending edits available for comparison. The rejection form keeps the reason and subject selections that still apply. For a blocked term closure, select **See unresolved reports** in the calendar to find the pending subjects and the next action for each student.

School administrators can open **Results → Audit history** to filter academic event summaries. Result and report screens link to the records' audit histories.

A mid-term transfer keeps the source result and creates a fresh draft from compatible scores. If the source has a published version, the transfer uses those published scores. A correction to the old enrollment changes only its own publication history.

## API

These paths are relative to `/api/v1/academic/result-entry` on the school's hostname. Mutations use the authenticated session's CSRF proof.

| Endpoint | Use |
| --- | --- |
| `GET /review-policy`, `PUT /review-policy` | Read or update the school-wide setting with `{ "classReviewRequired": true }` or `false`. |
| `GET /terms/:termId/lifecycle`, `PUT /terms/:termId/lifecycle` | Read the deadlines. A school admin can set a future `teacherEntryClosesAt` using an ISO timestamp with a timezone offset before the regular window closes. |
| `GET /terms` | List active and closed result terms. For teachers the list follows current subject and class assignments in each term. |
| `GET /terms/:termId/queue` | List results, student reports, or correction cases. Use `kind=results`, `reports`, or `corrections`. Filter by class, applicable subject, and the status for the selected queue. Counts cover all matching pages. |
| `GET /terms/:termId/report-classes` | List the authenticated class teacher's assigned classes. |
| `GET /terms/:termId/classes/:classId/reports` | List eligible reports, percentages, provisional positions, and the class-wide approval version. |
| `GET /terms/:termId/classes/:classId/reports/:enrollmentId` | Read a student report with subject marks, review state, and the current report version. |
| `POST /terms/:termId/classes/:classId/reports/:enrollmentId/:action` | Run `send` as the assigned class teacher or `approve` or `reject` as admin. Send the current `version`. Rejection also needs `reason` and `offeringIds`. |
| `POST /terms/:termId/classes/:classId/reports/approve-all` | Approve the ready reports in one transaction. Send the class list's `approvalVersion` as `version`. |
| `POST /terms/:termId/offerings/:offeringId/results/:enrollmentId/:action` | Run subject `submit` or `publish` with the current `revision`. |
| `POST …/results/:enrollmentId/request-correction` | Send the current revision and a `reason`. Use revision `0` when a result is missing. |
| `GET …/results/:enrollmentId/workspace` | Read the authorized editor state for one student and subject. This includes available actions, case details, and the official publication reference even when working marks are hidden. |
| `GET …/results/:enrollmentId/publications` | Read the immutable publication history, newest first. A result's `status` describes the working copy, and `officialPublication` identifies the currently published version. |
| `GET …/results/:enrollmentId/publications/:version` | Read a specific official snapshot for comparison. |
| `GET …/offerings/:offeringId/late-entry-candidates` | Find eligible students with missing results or unfinished drafts after the cutoff. School administrators only. |

School administrators can use `GET /api/v1/academic/terms/:termId/close-blockers` for the paginated list of student reports and subjects that currently prevent closure. It uses the same condition as the close action.

Percent is the mean of the submitted totals for all applicable subjects, rounded to two decimal places. Position uses that percentage within the current class. Complete reports tied at the same percentage share a position. Positions can change as more reports are completed.

Run `bash scripts/test-result-entry.sh` for the paid entry, whole-report review, and lifecycle HTTP workflows on disposable local PostgreSQL. The checks use the tenant runtime roles and cover review visibility, corrections, bulk approval, transfers, and concurrent publication.
