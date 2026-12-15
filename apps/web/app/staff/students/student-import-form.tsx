"use client";

import { useState, type FormEvent } from "react";
import { ImportReview } from "../imports/import-review";
import type { ImportIssue, ImportRow as JobRow } from "../imports/import-types";
import type { Classroom, Term } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";
import { downloadStudentTemplate, readStudentSpreadsheet, type ImportRow } from "./student-spreadsheet";

const classKey = (name: string) => name.trim().toLowerCase().replace(/\s+/gu, " ");

export function StudentImportForm({ classrooms, term }: { classrooms: Classroom[]; term: Term | null }) {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [assignments, setAssignments] = useState(new Map<string, string>());
  const [review, setReview] = useState<{ rows: JobRow[]; issues: ImportIssue[] }>();
  const byName = new Map<string, Classroom[]>();
  for (const classroom of classrooms) {
    const key = classKey(classroom.name);
    byName.set(key, [...(byName.get(key) ?? []), classroom]);
  }
  const matchClass = (name: string) => {
    const matches = byName.get(classKey(name));
    return matches?.find((classroom) => classroom.name === name)?.id ?? (matches?.length === 1 ? matches[0]?.id : undefined);
  };
  const unmatched = new Map<string, { label: string; count: number }>();
  for (const { className } of rows) {
    const key = classKey(className);
    if (!matchClass(className)) unmatched.set(key, { label: className, count: (unmatched.get(key)?.count ?? 0) + 1 });
  }

  async function parse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("spreadsheet");
    if (!(file instanceof File) || !file.name) return;
    setBusy(true); setError(undefined);
    try {
      setRows(await readStudentSpreadsheet(file));
      setAssignments(new Map());
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const repeats = new Map<string, number>();
    for (const { student: { admissionNumber } } of rows) {
      if (admissionNumber) repeats.set(admissionNumber, (repeats.get(admissionNumber) ?? 0) + 1);
    }
    const ready: JobRow[] = [];
    const issues: ImportIssue[] = [];
    for (const { key, number, className, student } of rows) {
      const classId = matchClass(className) ?? assignments.get(classKey(className));
      if (!classId) issues.push({ number, message: "Choose an active class." });
      else if (student.admissionNumber && (repeats.get(student.admissionNumber) ?? 0) > 1) {
        issues.push({ number, message: "The admission number appears more than once." });
      } else ready.push({ number, input: { key, classId, student } });
    }
    setReview({ rows: ready, issues });
  }

  function reset() {
    setReview(undefined); setRows([]); setAssignments(new Map());
  }

  return <details className="staff-panel">
    <summary>Import students</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {!term ? <Notice>Activate a term before importing students.</Notice> :
        classrooms.length === 0 ? <Notice>Create a class before importing students.</Notice> :
        review ? <ImportReview target={{ kind: "STUDENTS", termId: term.id }} rows={review.rows} issues={review.issues} reset={reset}>
          <details><summary>Roster preview · first {Math.min(rows.length, 20)} rows</summary><ul className="staff-list">
            {rows.slice(0, 20).map(({ number, student, className }) => <li key={number}>
              Row {number} · {student.firstName} {student.lastName} · {classrooms.find(({ id }) =>
                id === (matchClass(className) ?? assignments.get(classKey(className))))?.name ?? "Class needed"}
            </li>)}
          </ul></details>
        </ImportReview> : rows.length ? <form method="post" className="staff-stack" onSubmit={assign}>
          <p>{rows.length} roster rows for {term.name}.</p>
          {Array.from(unmatched, ([key, { label, count }]) => <label key={key}>
            {label ? `Unrecognized class “${label}” (${count})` : `Rows with no class (${count})`}
            <select value={assignments.get(key) ?? ""} required onChange={(event) => {
              const classId = event.target.value;
              setAssignments((previous) => new Map(previous).set(key, classId));
            }}>
              <option value="">Select a class</option>
              {classrooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>)}
          <div className="staff-actions">
            <button className="staff-button">Review class assignments</button>
            <button className="staff-text-button" type="button" onClick={reset}>Choose another spreadsheet</button>
          </div>
        </form> : <>
          <button className="staff-button staff-button-secondary" type="button" onClick={() => void downloadStudentTemplate().catch(setError)}>
            Download roster template
          </button>
          <form method="post" className="staff-inline-form" onSubmit={(event) => void parse(event)}>
            <label>Completed spreadsheet<input name="spreadsheet" type="file" accept=".csv,.xlsx" required /></label>
            <button className="staff-button" disabled={busy}>{busy ? "Reading…" : "Review spreadsheet"}</button>
          </form>
        </>}
    </div>
  </details>;
}
