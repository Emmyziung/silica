import { all, read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { termPath } from "../../staff-api";
import type { Classroom, Enrollment, StudentProfile } from "../../staff-api";
import { Notice } from "../../staff-ui";
import { StudentEnrollmentForm } from "../../students/student-enrollment-form";
import { StudentImportForm } from "../../students/student-import-form";
import { StudentParentAccess } from "../../students/student-parent-access";

export default async function StudentsPage() {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Student management is available to school administrators.</Notice>;
  const termId = term?.id;
  const [classrooms, students, placements, nextId] = await pageData("staff", () => Promise.all([
    all<Classroom>("academic/classes"), all<StudentProfile>("academic/students"),
    termId ? all<Enrollment>(termPath(termId) + "/enrollments") : [],
    read<{ admissionNumber: string }>("academic/students/generated-id"),
  ]));
  const enrollments = placements.filter(({ endedAt }) => !endedAt);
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
        classroom={placement.get(student.id)} />)}</ul>
    </section>
  </div>;
}
