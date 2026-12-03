import Link from "next/link";
import { all, read } from "../../server/express";
import { pageData, staffContext } from "../../server/session";
import { entryPath, termPath } from "../staff-api";
import type { Classroom, ClassSubject, StaffProfile, Subject, TeachingAssignment } from "../staff-api";
import { StaffIcon } from "../staff-icon";
import { Notice } from "../staff-ui";
import { ClassResultsSheet } from "./class-results-sheet";
import { ClassSettings } from "./class-settings";
import type { Contact } from "./class-contacts";

export async function StaffClassDetail({ classId }: { classId: string }) {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Class setup is available to school administrators.</Notice>;
  const id = encodeURIComponent(classId);
  const path = term ? termPath(term.id) : undefined;
  const [classroom, classes, subjects, offerings, teachers, assignments, contacts] = await pageData("staff", () => Promise.all([
    read<Classroom>("academic/classes/" + id),
    all<Classroom>("academic/classes"),
    path ? all<Subject>("academic/subjects") : [],
    path ? all<ClassSubject>(path + "/subject-offerings") : [],
    path ? all<StaffProfile>("academic/staff") : [],
    path ? all<TeachingAssignment>(path + "/assignments?classId=" + id) : [],
    term ? read<Contact[]>(entryPath(term.id) + "/classes/" + id + "/contacts") : [],
  ]));
  const assignedId = assignments.find(({ endedAt, subjectOfferingId }) => !endedAt && !subjectOfferingId)?.staffId;
  const teacher = teachers.find(({ id: staffId }) => staffId === assignedId)?.displayName;

  return <div className="class-detail">
    <details className="class-return">
      <summary>Class navigation</summary>
      <nav className="class-return-links" aria-label="Class navigation">
        <Link prefetch={false} href="/staff/classes"><StaffIcon name="classes" />All classes</Link>
        {classes.map(({ id: optionId, name }) => <Link key={optionId} prefetch={false} href={`/staff/classes/${optionId}`}
          aria-current={optionId === classId ? "page" : undefined}>{name}<StaffIcon name="chevron" /></Link>)}
      </nav>
    </details>
    {term ? <ClassResultsSheet classroom={classroom} term={term} teacher={teacher} /> : <section className="class-sheet class-sheet-header">
      <div><h1>{classroom.name}</h1><p className="class-sheet-term">No active term</p></div>
    </section>}
    <details className="class-settings">
      <summary>Class setup</summary>
      <ClassSettings classroom={classroom} termId={term?.id} classes={classes} subjects={subjects} offerings={offerings}
        teachers={teachers} assignedId={assignedId} contacts={contacts} />
    </details>
  </div>;
}
