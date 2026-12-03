import Link from "next/link";
import { all } from "../../server/express";
import { pageData, staffContext } from "../../server/session";
import { termPath } from "../staff-api";
import type { Classroom, ClassSubject, Enrollment, StaffProfile, Subject, TeachingAssignment } from "../staff-api";
import { Notice } from "../staff-ui";
import { CreateClassButton } from "./create-class-button";

export async function StaffClasses() {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Class setup is available to school administrators.</Notice>;
  const path = term ? termPath(term.id) : undefined;
  const [classes, teachers, enrollments, assignments, subjects, offerings] = await pageData("staff", () => Promise.all([
    all<Classroom>("academic/classes"),
    path ? all<StaffProfile>("academic/staff") : [],
    path ? all<Enrollment>(path + "/enrollments") : [],
    path ? all<TeachingAssignment>(path + "/assignments") : [],
    path ? all<Subject>("academic/subjects") : [],
    path ? all<ClassSubject>(path + "/subject-offerings") : [],
  ]));
  const counts = new Map<string, number>();
  for (const { classId, endedAt } of enrollments) {
    if (!endedAt) counts.set(classId, (counts.get(classId) ?? 0) + 1);
  }
  const names = new Map(teachers.map(({ id, displayName }) => [id, displayName]));
  const classTeachers = new Map(assignments.filter(({ endedAt, subjectOfferingId }) => !endedAt && !subjectOfferingId)
    .map(({ classId, staffId }) => [classId, names.get(staffId)]));

  return <section className="class-directory">
    <header className="class-directory-heading"><h1>Classes</h1>{term && <p>{term.name}</p>}</header>
    <ul className="class-grid" aria-label="Classes">
      <li><CreateClassButton classes={classes} teachers={teachers} term={term} subjects={subjects} offerings={offerings} /></li>
      {classes.map((classroom, index) => <li key={classroom.id}>
        <Link prefetch={false} className="class-grid-card" data-tone={index % 3} href={`/staff/classes/${classroom.id}`}>
          <div className="class-card-heading">
            <div><h2>{classroom.name}</h2>{classroom.parallelGroup && <p>{classroom.parallelGroup}</p>}</div>
            <span className="class-card-arrow" aria-hidden="true">↗</span>
          </div>
          <dl className="class-card-info">
            <div><dt>Students</dt><dd>{term ? counts.get(classroom.id) ?? 0 : "—"}</dd></div>
            <div><dt>Class teacher</dt><dd>{classTeachers.get(classroom.id) ?? "Unassigned"}</dd></div>
          </dl>
        </Link>
      </li>)}
    </ul>
  </section>;
}
