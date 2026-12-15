import Link from "next/link";
import { all, read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { formatDate, studentName, termPath } from "../../staff-api";
import type { Classroom, Enrollment, StudentProfile, Term } from "../../staff-api";
import { Notice } from "../../staff-ui";
import { StudentEnrollmentForm } from "../../students/student-enrollment-form";
import { StudentImportForm } from "../../students/student-import-form";
import { StudentLifecycle, type CurrentPlacement } from "../../students/student-lifecycle";
import { StudentAccountAccess } from "../../students/student-account-access";
import { StudentParentAccess } from "../../students/student-parent-access";

export default async function StudentsPage() {
  const { identity, term, school } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Student management is available to school administrators.</Notice>;
  const termId = term?.id;
  const [classrooms, profiles, placements, nextId, terms] = await pageData("staff", () => Promise.all([
    all<Classroom>("academic/classes"), all<StudentProfile>("academic/students?includeArchived=true"),
    termId ? all<Enrollment>(termPath(termId) + "/enrollments") : [],
    read<{ admissionNumber: string }>("academic/students/generated-id"),
    all<Term>("academic/terms"),
  ]));
  const students = profiles.filter(({ archivedAt }) => !archivedAt);
  const archived = profiles.filter(({ archivedAt }) => archivedAt);
  const enrollments = placements.filter(({ endedAt }) => !endedAt);
  const drafts = await pageData("staff", () => Promise.all(terms.filter(({ status }) => status === "DRAFT").map(async (draft) => ({
    term: draft, enrollments: await all<Enrollment>(termPath(draft.id) + "/enrollments"),
  }))));
  const currentPlacements = new Map<string, CurrentPlacement[]>();
  const currentTerms = term ? [{ term, enrollments }, ...drafts] : drafts;
  for (const { term: placementTerm, enrollments: termEnrollments } of currentTerms) {
    for (const { id, studentId, classId, endedAt } of termEnrollments) {
      if (endedAt) continue;
      const existing = currentPlacements.get(studentId) ?? [];
      existing.push({ id, classId, termId: placementTerm.id, termName: placementTerm.name, active: placementTerm.status === "ACTIVE" });
      currentPlacements.set(studentId, existing);
    }
  }
  const names = new Map(classrooms.map(({ id, name }) => [id, name]));
  const placement = new Map(enrollments.map(({ studentId, classId }) => [studentId, names.get(classId)]));

  return <div className="staff-stack staff-page">
    <h1>Students</h1>
    <StudentEnrollmentForm classrooms={classrooms} students={students} enrollments={enrollments} termId={termId}
      suggestedId={nextId.admissionNumber} />
    <StudentImportForm classrooms={classrooms} term={term} />
    <section className="staff-panel staff-stack">
      <h2>Student profiles</h2>
      {students.length === 0 && <Notice>No student profiles yet.</Notice>}
      <ul className="staff-list">{students.map((student) => <StudentParentAccess key={student.id} student={student}
        classroom={placement.get(student.id)}>
        <StudentAccountAccess student={student} />
        <Link href={`/staff/students/${student.id}/report-notifications`}>Report card notifications</Link>
        <StudentLifecycle student={student} placements={currentPlacements.get(student.id) ?? []} classrooms={classrooms} />
      </StudentParentAccess>)}</ul>
    </section>
    <section className="staff-panel staff-stack" id="archived-students" tabIndex={-1} aria-labelledby="archived-students-title">
      <h2 id="archived-students-title">Archived students</h2>
      {archived.length === 0 && <Notice>No archived students.</Notice>}
      {archived.length > 0 && <ul className="staff-list">{archived.map((student) => <li key={student.id} className="staff-list-row">
        <div><strong>{studentName(student)}</strong><p>{student.admissionNumber}</p></div>
        <div>{student.archivedAt && <p>Archived {formatDate(student.archivedAt, school.timezone)}</p>}
          {student.user && <StudentAccountAccess student={student} />}
          <Link href={`/staff/students/${student.id}/report-notifications`}>Report card notifications</Link></div>
      </li>)}</ul>}
    </section>
  </div>;
}
