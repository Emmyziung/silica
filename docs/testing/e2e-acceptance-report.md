# E2E acceptance test report

Date: 14 December 2026
Result: **Passed — 1 test, 1.7 minutes**

## What this test covers

- Resets only the guarded local `silica_test` database before the run.
- Reapplies every migration and seeds predictable data for two schools.
- Signs in a school administrator and completes authenticator enrollment.
- Confirms the **Add class** tile is the final grid item and fits a mobile viewport.
- Sets the score-entry cutoff.
- Signs in a subject teacher, saves `32` classwork and `50` exam marks, then submits them.
- Confirms a session from the first school is not accepted on the second school hostname.
- Signs in the class teacher and sends the completed student report for admin review.
- Approves the report, closes the cutoff in the disposable test database, and publishes it.
- Signs in the linked parent and confirms the published Mathematics result is `82 / 100 · A`.

## Functional failures found

None in the tested happy-path workflow.

## Non-blocking observations

- Next.js reports that the Add class classroom image is the Largest Contentful Paint image and suggests eager loading it when it is above the fold. The page still renders correctly.
- PostgreSQL emits a deprecation warning about calling `client.query()` while a query is already executing. The workflow completes, but the database call path should be reviewed before upgrading to `pg` 9.
- This Mac runs macOS 11, so the suite uses the installed Google Chrome 138. The downloaded current Chromium and the available WebKit build cannot run correctly on this OS.

No application behavior was changed to make a failing workflow pass. Changes made during this work are limited to test setup, fixtures, isolation, and assertions.
