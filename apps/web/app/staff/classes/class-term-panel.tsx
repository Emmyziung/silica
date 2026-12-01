import Link from "next/link";
import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { all, termPath, write } from "../staff-api";
import type { Classroom, ClassSubject, StaffProfile, Subject, TeachingAssignment } from "../staff-api";
import { ErrorNotice, Notice, useResource } from "../staff-ui";
import { ClassSubjectsEditor } from "./class-subjects-editor";
import { ClassSubmittedResults } from "./class-submitted-results";
import { ClassContacts } from "./class-contacts";

export function ClassTermPanel({ classroom, classes, termId }: { classroom: Classroom; classes: Classroom[]; termId: string }) {
  const path = termPath(termId);
  const load = useCallback(async () => {
    const [subjects, offerings, teachers, assignments] = await Promise.all([
      all<Subject>("academic/subjects"), all<ClassSubject>(`${path}/subject-offerings`), all<StaffProfile>("academic/staff"),
      all<TeachingAssignment>(`${path}/assignments?classId=${classroom.id}`),
    ]);
    return { subjects, offerings, teachers, currentTeacher: assignments.find((row) => !row.endedAt && row.subjectOfferingId === null) };
  }, [classroom.id, path]);
  const { data, error, reload } = useResource(load);
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const staffId = String(new FormData(event.currentTarget).get("teacher"));
    const current = data?.currentTeacher;
    setBusy(true); setFailure(undefined);
    try {
      await write(current ? `${path}/assignments/${current.id}/replace` : `${path}/class-teachers`, "POST",
        current ? { staffId } : { classId: classroom.id, staffId });
      reload();
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Notice>Loading class details…</Notice>;
  return <>
    <ClassSubjectsEditor classId={classroom.id} path={path} subjects={data.subjects} offerings={data.offerings} classes={classes} reload={reload} />
    <section className="staff-panel staff-stack">
      <h2>Class teacher</h2>
      <ErrorNotice error={failure} />
      {data.teachers.length ? <form className="staff-inline-form" onSubmit={(event) => void assign(event)}>
        <label>Choose a teacher<select name="teacher" required defaultValue={data.currentTeacher?.staffId ?? ""}>
          <option value="" disabled>Select a teacher</option>
          {data.teachers.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
        </select></label>
        <button className="staff-button" disabled={busy}>Save class teacher</button>
      </form> : <p><Link className="staff-back" href="/staff/teachers#invite-teacher">Add a teacher</Link></p>}
    </section>
    <ClassSubmittedResults termId={termId} subjects={data.subjects} offerings={data.offerings.filter((offering) => offering.classId === classroom.id)} />
    <ClassContacts termId={termId} classId={classroom.id} />
  </>;
}
