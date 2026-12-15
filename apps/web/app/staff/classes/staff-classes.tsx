import Link from "next/link";
import { all } from "../../server/express";
import { pageData, staffContext } from "../../server/session";
import { termPath } from "../staff-api";
import type { Classroom, ClassSubject, Enrollment, StaffProfile, Subject, TeachingAssignment } from "../staff-api";
import { StaffIcon } from "../staff-icon";
import { Notice } from "../staff-ui";
import { BulkClassSubjects } from "./bulk-class-subjects";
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
  const subjectNames = new Map(subjects.map(({ id, name }) => [id, name]));
  const subjectsByClass = new Map<string, string[]>();
  for (const { classId, subjectId } of offerings) {
    const name = subjectNames.get(subjectId);
    if (!name) continue;
    const classSubjects = subjectsByClass.get(classId) ?? [];
    classSubjects.push(name);
    subjectsByClass.set(classId, classSubjects);
  }

  return <section className="class-directory">
    <header className="class-directory-heading">
      <div><h1>Classes</h1><p>{term ? `${term.name} · Class setup and results` : "Set up classes for your school"}</p></div>
      <p className="class-directory-count"><StaffIcon name="classes" />{classes.length} {classes.length === 1 ? "class" : "classes"}</p>
    </header>
    {term && classes.length > 0 && subjects.length > 0 && <BulkClassSubjects termId={term.id} classes={classes} subjects={subjects} />}
    <ul className="class-grid" aria-label="Classes">
      {classes.map((classroom, index) => <li key={classroom.id}>
        <ClassCard classroom={classroom} tone={index % 5} studentCount={term ? counts.get(classroom.id) ?? 0 : null}
          teacher={classTeachers.get(classroom.id)} subjects={subjectsByClass.get(classroom.id) ?? []} />
      </li>)}
      <li className="class-create-item"><CreateClassButton classes={classes} teachers={teachers} term={term} subjects={subjects} offerings={offerings} /></li>
    </ul>
  </section>;
}

function ClassCard({ classroom, tone, studentCount, teacher, subjects }: {
  classroom: Classroom; tone: number; studentCount: number | null; teacher: string | undefined; subjects: string[];
}) {
  const visibleSubjects = subjects.slice(0, 2);
  const remaining = subjects.length - visibleSubjects.length;
  return <Link prefetch={false} className="class-grid-card" data-tone={tone} href={`/staff/classes/${classroom.id}`}>
    <div className="class-card-icons">
      <span className="class-card-book"><StaffIcon name="book" /></span>
      <span className="class-card-arrow"><StaffIcon name="open" /></span>
    </div>
    <div className="class-card-heading">
      <h2>{classroom.name}</h2>
      {classroom.parallelGroup && <span>{classroom.parallelGroup}</span>}
    </div>
    <dl className="class-card-students">
      <dt>{studentCount === 1 ? "Student" : "Students"}</dt><dd>{studentCount ?? "—"}</dd>
    </dl>
    <div className="class-card-footer">
      <dl><dt>Class teacher</dt><dd>{teacher ?? "Unassigned"}</dd></dl>
      {visibleSubjects.length > 0 && <ul className="class-card-subjects" aria-label="Subjects offered">
        {visibleSubjects.map((subject) => <li key={subject}>{subject}</li>)}
        {remaining > 0 && <li aria-label={`${remaining} more subjects`}>+{remaining}</li>}
      </ul>}
    </div>
  </Link>;
}
