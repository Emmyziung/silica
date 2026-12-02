"use client";

import { useCallback } from "react";
import { all, termPath } from "../../staff-api";
import type { Classroom, Enrollment, StudentProfile, Term } from "../../staff-api";
import { ErrorNotice, Notice, useResource } from "../../staff-ui";
import { useStaff } from "../../staff-workspace";
import { StudentEnrollmentForm } from "../../students/student-enrollment-form";
import { StudentImportForm } from "../../students/student-import-form";
import { StudentParentAccess } from "../../students/student-parent-access";

export default function StudentsPage() {
  const { identity, term } = useStaff();
  return identity.role === "SCHOOL_ADMIN" ? <StudentManagement term={term} /> : <Notice>Student management is available to school administrators.</Notice>;
}

function StudentManagement({ term }: { term: Term | null }) {
  const termId = term?.id;
  const load = useCallback(async () => {
    const [classrooms, students, placements] = await Promise.all([
      all<Classroom>("academic/classes"), all<StudentProfile>("academic/students"),
      termId ? all<Enrollment>(`${termPath(termId)}/enrollments`) : Promise.resolve([]),
    ]);
    return { classrooms, students, enrollments: placements.filter(({ endedAt }) => !endedAt) };
  }, [termId]);
  const { data, error, reload } = useResource(load);
  const placement = new Map(data?.enrollments.map(({ studentId, classId }) => [studentId, data.classrooms.find(({ id }) => id === classId)?.name]));

  return <div className="staff-stack staff-page">
    <h1>Students</h1>
    <ErrorNotice error={error} />
    {!data && !error && <Notice>Loading students…</Notice>}
    {data && <>
      <StudentEnrollmentForm classrooms={data.classrooms} students={data.students} enrollments={data.enrollments} termId={termId} reload={reload} />
      <StudentImportForm classrooms={data.classrooms} term={term} reload={reload} />
      <section className="staff-panel staff-stack">
        <h2>Student profiles</h2>
        {data.students.length === 0 && <Notice>No student profiles yet.</Notice>}
        <ul className="staff-list">{data.students.map((student) => <StudentParentAccess key={student.id} student={student} classroom={placement.get(student.id)} reload={reload} />)}</ul>
      </section>
    </>}
  </div>;
}
