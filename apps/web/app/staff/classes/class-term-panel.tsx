import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { setClassTeacher } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, ClassSubject, StaffProfile, Subject } from "../staff-api";
import { ErrorNotice } from "../staff-ui";
import { ClassSubjectsEditor } from "./class-subjects-editor";
import { ClassContacts, type Contact } from "./class-contacts";

export type ClassTermData = {
  classroom: Classroom; classes: Classroom[]; subjects: Subject[]; offerings: ClassSubject[];
  teachers: StaffProfile[]; assignedId: string | undefined; contacts: Contact[];
};

export function ClassTermPanel({ classroom, classes, termId, subjects, offerings, teachers, assignedId, contacts }: ClassTermData & { termId: string }) {
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const staffId = String(new FormData(event.currentTarget).get("teacher"));
    setBusy(true);
    setFailure(undefined);
    try { actionData(await setClassTeacher(termId, classroom.id, staffId)); }
    catch (problem) { setFailure(problem); }
    finally { setBusy(false); }
  }

  return <>
    <ClassSubjectsEditor classId={classroom.id} termId={termId} subjects={subjects} offerings={offerings} classes={classes} />
    <section className="staff-panel staff-stack">
      <h2>Class teacher</h2>
      <ErrorNotice error={failure} />
      {teachers.length ? <form method="post" className="staff-inline-form" onSubmit={(event) => void assign(event)}>
        <label>Choose a teacher<select name="teacher" key={assignedId} required defaultValue={assignedId ?? ""}>
          <option value="" disabled>Select a teacher</option>
          {teachers.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
        </select></label>
        <button className="staff-button" disabled={busy}>Save class teacher</button>
      </form> : <p><Link prefetch={false} className="staff-back" href="/staff/teachers#invite-teacher">Add a teacher</Link></p>}
    </section>
    <ClassContacts termId={termId} classId={classroom.id} contacts={contacts} />
  </>;
}
