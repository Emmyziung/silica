# Staff workspace and parent access

## Classes and teachers

School administrators land on **Classes**. Cards show active-term enrollment counts and class teachers. **Create class** opens a guided form for the class name, subjects, and class teacher. An empty school gets an editable `Class 1` when its admin completes sign-in. **Class setup** on each class page holds the editing and deletion controls. A class can be deleted while it has no enrollment history or other academic references. The existing archive behavior remains available in the API.

Set the class’s subjects for the active term and mark elective subjects **Optional**. Subject templates come from other classes in that term. A combination of subject IDs appears once in the template list. Use the same **Year group** value for parallel arms, such as JSS 1A and JSS 1B both belonging to JSS 1.

Set the class teacher on the class page. **Teachers** takes a name and email, creates the staff profile, and queues an invitation in one transaction. Choose one or more classes to see their offered subjects. When other arms in the year group offer the same subjects, the page asks before applying the selection to them. Existing subject assignments can still be replaced explicitly through the assignment API.

Class teachers open **Class reports** to see subject marks as teachers submit them. **Send to admin** becomes available once all the student's applicable marks are in. Admins see complete reports after they are sent, or once ready under direct approval. They can approve the whole report, return selected subjects for correction, or approve all ready reports for the class. The green check marks approval and the red X marks a returned report. Percent and Position come from the backend. **Manage credits** holds the term balance and allocation controls.

## Students and optional subjects

Create a profile with first and last names. Middle name and parent email are optional at enrollment. **ID number** accepts the school’s admission number or an eight-character ID suggested by Silica. The form remembers the automatic-ID preference on that school’s site. Each student keeps the internal UUID used by enrollments, credits, and results.

Upload `.csv` or `.xlsx` files with `First name` and `Last name` headings. Optional columns are `Class`, `Middle name`, `ID number` (or `Admission number`), and `Parent email` (or `Email`). Format the Excel ID column as text when IDs have leading zeros. The importer reads the first sheet, generates missing IDs, and enrolls every successful row in the school’s active term. Review the spreadsheet and choose a class for blank or unrecognized entries before importing. Resuming an interrupted upload reuses the row IDs from that upload.

On an optional subject’s roster, the assigned subject teacher can mark a student **Not taking subject**. The student moves off that score-entry roster without creating a mark or grade. The teacher can find the student under **Not taking subject** and choose **Add back**. A student with an existing result or open correction stays on the roster so the school retains their record.

## Parent access

The class teacher can enter missing parent emails from their assigned class roster. The school admin can review contact details and approve access from **Students**. Enrollment and marking work while the parent email is missing.

Approving access queues an activation link for a new parent, or links the child to an existing parent account at the school. One email can be recorded on multiple student profiles. Each child needs its own school-approved link. Changing a student’s parent email removes the existing link so the school can review the replacement. Removing access to one child leaves links to any siblings intact.

Parents set their password via the activation email and sign in through `/parent/sign-in` on their school’s site. They can switch between linked children and view each child’s published results. Password reset uses the verified email. Staff and parent pages render on the server, with form submissions handled by Next.js Server Actions. Production delivery through Postmark belongs to the deployment checks. [Local setup](staff-demo.md) · [Production readiness](../AUTH_PRODUCTION_READINESS.md)
