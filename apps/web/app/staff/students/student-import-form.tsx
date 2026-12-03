"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { importStudentBatch, type ImportResponse } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, Term } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";
import { readStudentSpreadsheet, type ImportRow } from "./student-spreadsheet";

type AssignedRow = Omit<ImportRow, "className"> & { classId: string };
const classKey = (name: string) => name.trim().toLowerCase().replace(/\s+/gu, " ");

export function StudentImportForm({ classrooms, term }: { classrooms: Classroom[]; term: Term | null }) {
  const router = useRouter();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<ImportResponse>();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [assignments, setAssignments] = useState(new Map<string, string>());
  const [remaining, setRemaining] = useState<AssignedRow[]>([]);
  const byName = new Map<string, Classroom[]>();
  for (const classroom of classrooms) {
    const key = classKey(classroom.name);
    const matches = byName.get(key) ?? [];
    matches.push(classroom);
    byName.set(key, matches);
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

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("spreadsheet");
    setBusy(true);
    setError(undefined);
    setSummary(undefined);
    try {
      if (!(file instanceof File) || !file.name) throw new Error("Choose a spreadsheet to import.");
      setRows(await readStudentSpreadsheet(file));
      setAssignments(new Map());
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  async function importRows(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!term) return;
    const pending = remaining.length ? remaining : rows.map(({ className, ...row }) => {
      const key = classKey(className);
      return { ...row, classId: matchClass(className) ?? assignments.get(key) ?? "" };
    });
    if (!pending.length || pending.some(({ classId }) => !classId)) return;
    setBusy(true);
    setError(undefined);
    let output: ImportResponse = remaining.length && summary ? summary : { accepted: [], errors: [] };
    setSummary(output);
    try {
      for (let offset = 0; offset < pending.length; offset += 15) {
        setRemaining(pending.slice(offset));
        const reply = actionData(await importStudentBatch({
          rows: pending.slice(offset, offset + 15), expectedActiveTermId: term.id,
        }));
        output = { accepted: [...output.accepted, ...reply.accepted], errors: [...output.errors, ...reply.errors] };
        setSummary(output);
      }
      setRemaining([]);
      setRows([]);
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return <details className="staff-panel">
    <summary>Import students</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {!term ? <Notice>Activate a term before importing students.</Notice> :
        classrooms.length === 0 ? <Notice>Create a class before importing students.</Notice> :
        rows.length === 0 ? <form method="post" className="staff-stack" onSubmit={(event) => void review(event)}>
          <p>Use a CSV or Excel file with First name and Last name columns. You can also include Class, Middle name, ID number, and Parent email.</p>
          <fieldset className="staff-inline-form" disabled={busy}>
            <label>Spreadsheet<input name="spreadsheet" type="file" accept=".csv,.xlsx" required /></label>
            <button className="staff-button">{busy ? "Reading…" : "Review spreadsheet"}</button>
          </fieldset>
        </form> : <form method="post" className="staff-stack" onSubmit={(event) => void importRows(event)}>
          <p>{rows.length} {rows.length === 1 ? "student" : "students"} to enroll in {term.name}.</p>
          <fieldset className="staff-stack" disabled={busy}>
            {!remaining.length && Array.from(unmatched, ([key, { label, count }]) => <label key={key}>
              {label ? `Unrecognized class “${label}” (${count})` : `Class for rows with no class (${count})`}
              <select value={assignments.get(key) ?? ""} required onChange={(event) => {
                const classId = event.target.value;
                setAssignments((previous) => new Map(previous).set(key, classId));
              }}>
                <option value="">Select a class</option>
                {classrooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>)}
            <div className="staff-actions">
              <button className="staff-button">{busy ? "Importing…" : remaining.length ? "Resume import" : "Import students"}</button>
              {!remaining.length && <button type="button" className="staff-text-button" onClick={() => setRows([])}>Choose another file</button>}
            </div>
          </fieldset>
        </form>}
      {summary && <Notice>{summary.accepted.length} imported · {summary.errors.length} need attention.</Notice>}
      {summary && summary.errors.length > 0 && <ul className="staff-list">{summary.errors.map(({ row, message }) =>
        <li key={row} className="staff-list-row"><strong>Row {row}</strong>{message}</li>)}</ul>}
    </div>
  </details>;
}
