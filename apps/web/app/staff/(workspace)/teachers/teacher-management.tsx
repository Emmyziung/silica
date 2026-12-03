"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { inviteTeacher, assignTeacherSubjects } from "../../../server/staff-actions";
import { actionData } from "../../../server/portal-errors";
import type { Classroom, ClassSubject, StaffProfile, Subject } from "../../staff-api";
import { ErrorNotice, Notice } from "../../staff-ui";

type Selections = Record<string, string[]>;
type TeacherData = { teachers: StaffProfile[]; classes: Classroom[]; subjects: Subject[]; offerings: ClassSubject[] };

export function TeacherManagement({ termId, data }: { termId: string | undefined; data: TeacherData }) {
  const [selections, setSelections] = useState<Selections>({});
  const [target, setTarget] = useState<StaffProfile>();
  const [failure, setFailure] = useState<unknown>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const subjectsFor = (id: string) => data.offerings.filter((offering) => offering.classId === id).map(({ subjectId }) => subjectId);

  function includeOtherArms(): Selections {
    const suggestions: Selections = {};
    for (const [classId, subjectIds] of Object.entries(selections)) {
      const group = data.classes.find(({ id }) => id === classId)?.parallelGroup?.toLowerCase();
      if (!group || !subjectIds.length) continue;
      const offered = subjectsFor(classId).sort().join(",");
      for (const classroom of data.classes) {
        if (classroom.id in selections || classroom.parallelGroup?.toLowerCase() !== group || subjectsFor(classroom.id).sort().join(",") !== offered) continue;
        suggestions[classroom.id] = [...new Set([...(suggestions[classroom.id] ?? []), ...subjectIds])];
      }
    }
    const names = data.classes.filter(({ id }) => id in suggestions).map(({ name }) => name) ?? [];
    return names.length && window.confirm(`Apply the same subjects to ${names.join(", ")}?`) ? { ...selections, ...suggestions } : selections;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const classes = Object.entries(includeOtherArms()).filter(([, subjectIds]) => subjectIds.length).map(([classId, subjectIds]) => ({ classId, subjectIds }));
    setBusy(true); setFailure(undefined); setMessage("");
    try {
      const teacher = target ?? actionData(await inviteTeacher(String(fields.get("displayName")), String(fields.get("email"))));
      setTarget(teacher);
      if (termId && classes.length) actionData(await assignTeacherSubjects(termId, teacher.id, classes));
      setMessage(target ? "Teaching assignments saved." : "The teacher’s invitation is queued.");
      setTarget(undefined);
      setSelections({});
      form.reset();
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <div className="staff-page staff-stack">
    <h1>Teachers</h1>
    <ErrorNotice error={failure} />
    {message && <Notice kind="success">{message}</Notice>}
    <section className="staff-panel staff-stack" id="invite-teacher">
      <h2>{target ? `Assign ${target.displayName}` : "Add teacher"}</h2>
      <form method="post" className="staff-stack" onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy} className="staff-stack">
          {!target && <div className="staff-form-grid">
            <label>Name<input name="displayName" required maxLength={100} /></label>
            <label>Email address<input name="email" type="email" required /></label>
          </div>}
          {termId && <fieldset className="staff-stack">
            <legend>Classes and subjects</legend>
            {!data.classes.length && <p>Add a class and its subjects before assigning a teacher.</p>}
            {data.classes.map((classroom) => {
              const available = data.subjects.filter(({ id }) => subjectsFor(classroom.id).includes(id));
              return <div className="staff-stack" key={classroom.id}>
                <label className="staff-checkbox"><input type="checkbox" checked={classroom.id in selections}
                  onChange={(event) => setSelections((previous) => {
                    const next = { ...previous };
                    if (event.target.checked) next[classroom.id] = [];
                    else delete next[classroom.id];
                    return next;
                  })} />{classroom.name}</label>
                {classroom.id in selections && <div className="staff-checkbox-set">
                  {available.length === 0 && <p>This class has no subjects yet.</p>}
                  {available.map(({ id, name }) => <label className="staff-checkbox" key={id}>
                    <input type="checkbox" aria-label={`${classroom.name} ${name}`} checked={selections[classroom.id]?.includes(id) ?? false}
                      onChange={(event) => setSelections((previous) => {
                        const current = previous[classroom.id] ?? [];
                        return { ...previous, [classroom.id]: event.target.checked ? [...current, id] : current.filter((subjectId) => subjectId !== id) };
                      })} />{name}</label>)}
                </div>}
              </div>;
            })}
          </fieldset>}
          <div className="staff-actions">
            <button className="staff-button" disabled={Boolean(target) && !Object.values(selections).some((ids) => ids.length)}>{busy ? "Saving…" : target ? "Save assignments" : "Invite teacher"}</button>
            {target && <button type="button" className="staff-text-button" onClick={() => { setTarget(undefined); setSelections({}); setFailure(undefined); }}>Back to invitations</button>}
          </div>
        </fieldset>
      </form>
    </section>
    <section className="staff-panel staff-stack">
      <h2>Teachers</h2>
      {data.teachers.length === 0 && <Notice>No teachers have been added.</Notice>}
      <ul className="staff-list">{data.teachers.map((teacher) => <li className="staff-list-row" key={teacher.id}>
        <strong>{teacher.displayName}</strong>
        {termId && <a className="staff-button staff-button-secondary" href="#invite-teacher" onClick={() => { setTarget(teacher); setSelections({}); setFailure(undefined); }}>Assign classes</a>}
      </li>)}</ul>
    </section>
  </div>;
}
