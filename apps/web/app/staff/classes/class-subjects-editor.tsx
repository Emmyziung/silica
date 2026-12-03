import { useState } from "react";
import type { FormEvent } from "react";
import { createSubject, setClassSubjects } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, ClassSubject, Subject } from "../staff-api";
import { ErrorNotice } from "../staff-ui";
import { subjectsForClass, subjectTemplates } from "./class-subject-selection";

export function ClassSubjectsEditor({ classId, termId, subjects, offerings, classes }: {
  classId: string; termId: string; subjects: Subject[]; offerings: ClassSubject[]; classes: Classroom[];
}) {
  const [chosen, setChosen] = useState(() => subjectsForClass(offerings, classId));
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const templates = subjectTemplates(classes, offerings, classId);

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<unknown>) {
    event.preventDefault();
    setBusy(true); setFailure(undefined);
    try { await action(); } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Subjects offered</h2>
    <ErrorNotice error={failure} />
    {templates.length > 0 && <label>Use a template<select defaultValue="" onChange={(event) => {
      const template = templates.find(({ id }) => id === event.target.value);
      if (template) setChosen(template.subjects);
    }}>
      <option value="" disabled>Choose a class</option>
      {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>}
    {subjects.length > 0 && <form method="post" className="staff-stack" onSubmit={(event) => void submit(event, async () => actionData(await setClassSubjects(termId, classId, chosen)))}>
      <ul className="staff-list">
        {subjects.map(({ id, name }) => {
          const item = chosen.find(({ subjectId }) => subjectId === id);
          return <li className="staff-list-row" key={id}>
            <label className="staff-checkbox"><input type="checkbox" checked={Boolean(item)} onChange={(event) => setChosen((current) =>
              event.target.checked ? [...current, { subjectId: id, optional: false }] : current.filter(({ subjectId }) => subjectId !== id))} />{name}</label>
            {item && <label className="staff-checkbox"><input type="checkbox" checked={item.optional}
              aria-label={`${name} optional`} onChange={(event) => setChosen((current) => current.map((choice) => choice.subjectId === id ? { ...choice, optional: event.target.checked } : choice))} />Optional</label>}
          </li>;
        })}
      </ul>
      <div><button className="staff-button" disabled={busy}>Save subjects</button></div>
    </form>}
    <form method="post" className="staff-inline-form" onSubmit={(event) => {
      const name = String(new FormData(event.currentTarget).get("subject"));
      void submit(event, async () => actionData(await createSubject(name)));
    }}>
      <label>New subject<input name="subject" maxLength={100} required /></label>
      <button className="staff-button staff-button-secondary" disabled={busy}>Create subject</button>
    </form>
  </section>;
}
