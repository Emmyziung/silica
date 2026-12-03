import { all, read } from "../../server/express";
import { pageData, staffContext } from "../../server/session";
import { entryPath, termPath } from "../staff-api";
import type { Classroom, ClassSubject, StaffProfile, Subject, TeachingAssignment } from "../staff-api";
import { Notice } from "../staff-ui";
import { ClassBreadcrumb } from "./class-breadcrumb";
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
    path ? all<Classroom>("academic/classes") : [],
    path ? all<Subject>("academic/subjects") : [],
    path ? all<ClassSubject>(path + "/subject-offerings") : [],
    path ? all<StaffProfile>("academic/staff") : [],
    path ? all<TeachingAssignment>(path + "/assignments?classId=" + id) : [],
    term ? read<Contact[]>(entryPath(term.id) + "/classes/" + id + "/contacts") : [],
  ]));
  const assignedId = assignments.find(({ endedAt, subjectOfferingId }) => !endedAt && !subjectOfferingId)?.staffId;

  return <div className="class-detail">
    <ClassBreadcrumb classroom={classroom} />
    <header className="class-review-heading">
      <h1>{classroom.name}</h1>
      <p>{term ? `${term.name} results` : "No active term"}</p>
    </header>
    {term && <ClassResultsSheet classroom={classroom} term={term} offerings={offerings.filter((entry) => entry.classId === classroom.id)} />}
    <details className="class-settings">
      <summary>Class setup</summary>
      <ClassSettings classroom={classroom} termId={term?.id} classes={classes} subjects={subjects} offerings={offerings}
        teachers={teachers} assignedId={assignedId} contacts={contacts} />
    </details>
  </div>;
}
