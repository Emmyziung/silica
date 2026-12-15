"use client";

import { useState, type FormEvent } from "react";
import { addSubjectsToClasses, previewSubjectsForClasses, type BulkSubjectsPreview } from "../../server/bulk-class-subject-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, Subject } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

export function BulkClassSubjects({ termId, classes, subjects }: { termId: string; classes: Classroom[]; subjects: Subject[] }) {
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BulkSubjectsPreview>();
  const [selection, setSelection] = useState<{ classIds: string[]; subjects: { subjectId: string; optional: boolean }[] }>();

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const payload = { classIds: fields.getAll("classId").map(String), subjects: fields.getAll("subjectId").map((id) => ({
      subjectId: String(id), optional: fields.get("kind-" + String(id)) === "elective",
    })) };
    setError(undefined); setMessage("");
    if (!payload.classIds.length || !payload.subjects.length) { setError({ message: "Choose classes and subjects." }); return; }
    setBusy(true);
    try {
      setPreview(actionData(await previewSubjectsForClasses(termId, payload)));
      setSelection(payload);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!preview || !selection) return;
    setBusy(true); setError(undefined);
    try {
      const result = actionData(await addSubjectsToClasses(termId, selection, preview.preview));
      setMessage(result.added + (result.added === 1 ? " class subject added." : " class subjects added."));
      setPreview(undefined); setSelection(undefined);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  return <details className="staff-panel">
    <summary>Add subjects to several classes</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {message && <Notice kind="success">{message}</Notice>}
      {preview ? <>
        <ul className="staff-list">{preview.rows.map(({ classId, name, subjects }) => <li key={classId} className="staff-list-row">
          <div><strong>{name}</strong><ul>{subjects.map((subject) => <li key={subject.subjectId}>
            {subject.name} · {subject.action === "ADD" ? "Add as " + (subject.optional ? "elective" : "required") :
              subject.action === "PRESENT" ? "Already offered" : "Already offered with different elective settings"}
          </li>)}</ul></div>
        </li>)}</ul>
        <div className="staff-actions">
          <button className="staff-button" type="button" disabled={busy || !preview.rows.some(({ subjects }) => subjects.some(({ action }) => action === "ADD"))}
            onClick={() => void apply()}>Add eligible subjects</button>
          <button className="staff-text-button" type="button" disabled={busy} onClick={() => setPreview(undefined)}>Change selection</button>
        </div>
      </> : <form className="staff-stack" method="post" onSubmit={(event) => void review(event)}>
        <fieldset className="staff-stack" disabled={busy}><legend>Classes</legend>
          {classes.map(({ id, name }) => <label className="staff-actions" key={id}><input type="checkbox" name="classId" value={id}
            defaultChecked={selection?.classIds.includes(id)} />{name}</label>)}
        </fieldset>
        <fieldset className="staff-stack" disabled={busy}><legend>Subjects</legend>
          {subjects.map(({ id, name }) => <div className="staff-actions" key={id}>
            <label className="staff-actions"><input type="checkbox" name="subjectId" value={id}
              defaultChecked={selection?.subjects.some(({ subjectId }) => subjectId === id)} />{name}</label>
            <select name={"kind-" + id} aria-label={name + " participation"} defaultValue={selection?.subjects.find(({ subjectId }) => subjectId === id)?.optional ? "elective" : "required"}>
              <option value="required">Required</option><option value="elective">Elective</option>
            </select>
          </div>)}
        </fieldset>
        <button className="staff-button staff-button-secondary" disabled={busy}>Preview class subjects</button>
      </form>}
    </div>
  </details>;
}
