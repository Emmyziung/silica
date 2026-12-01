import { useState } from "react";
import type { FormEvent } from "react";
import { write } from "../staff-api";
import type { Classroom, ClassSubject, Subject } from "../staff-api";
import { ErrorNotice } from "../staff-ui";

type Selection = { subjectId: string; optional: boolean }[];

export function ClassSubjectsEditor({ classId, path, subjects, offerings, classes, reload }: {
  classId: string; path: string; subjects: Subject[]; offerings: ClassSubject[]; classes: Classroom[]; reload: () => void;
}) {
  const choices = (id: string): Selection => offerings.filter((offering) => offering.classId === id).map(({ subjectId, optional }) => ({ subjectId, optional }));
  const [chosen, setChosen] = useState(() => choices(classId));
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const combinations = new Set<string>();
  const templates = classes.filter((candidate) => {
    if (candidate.id === classId) return false;
    const key = choices(candidate.id).map(({ subjectId }) => subjectId).sort().join(",");
    if (!key || combinations.has(key)) return false;
    combinations.add(key);
    return true;
  });

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<unknown>) {
    event.preventDefault();
    setBusy(true); setFailure(undefined);
    try { await action(); reload(); } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Subjects offered</h2>
    <ErrorNotice error={failure} />
    {templates.length > 0 && <label>Use a template<select defaultValue="" onChange={(event) => setChosen(choices(event.target.value))}>
      <option value="" disabled>Choose a class</option>
      {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>}
    {subjects.length > 0 && <form className="staff-stack" onSubmit={(event) => void submit(event, () => write(`${path}/classes/${classId}/subjects`, "PUT", { subjects: chosen }))}>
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
    <form className="staff-inline-form" onSubmit={(event) => {
      const name = String(new FormData(event.currentTarget).get("subject"));
      void submit(event, () => write("academic/subjects", "POST", { name }));
    }}>
      <label>New subject<input name="subject" maxLength={100} required /></label>
      <button className="staff-button staff-button-secondary" disabled={busy}>Create subject</button>
    </form>
  </section>;
}
