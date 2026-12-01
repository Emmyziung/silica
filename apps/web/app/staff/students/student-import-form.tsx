import { useState } from "react";
import type { FormEvent } from "react";
import { write } from "../staff-api";
import type { Classroom } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";
import { readStudentSpreadsheet, type ImportRow } from "./student-spreadsheet";

type ImportResponse = { accepted: { row: number }[]; errors: { row: number; message: string }[] };

export function StudentImportForm({ classrooms, termId, reload }: { classrooms: Classroom[]; termId: string | undefined; reload: () => void }) {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<ImportResponse>();
  const [remaining, setRemaining] = useState<ImportRow[]>([]);
  const [placement, setPlacement] = useState<{ termId: string; classId: string }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const file = fields.get("spreadsheet");
    const classId = String(fields.get("classId") ?? "");
    const destination = remaining.length ? placement : termId && classId ? { termId, classId } : undefined;
    setBusy(true); setError(undefined);
    try {
      const rows = remaining.length ? remaining : file instanceof File ? await readStudentSpreadsheet(file) : [];
      if (rows.length === 0) throw new Error("Choose a spreadsheet to import.");
      setPlacement(destination);
      const output: ImportResponse = remaining.length && summary ? { accepted: [...summary.accepted], errors: [...summary.errors] } : { accepted: [], errors: [] };
      setSummary(output);
      for (let offset = 0; offset < rows.length; offset += 15) {
        setRemaining(rows.slice(offset));
        const reply = await write<ImportResponse>("academic/students/import", "POST", { rows: rows.slice(offset, offset + 15), placement: destination });
        output.accepted.push(...reply.accepted);
        output.errors.push(...reply.errors);
        setSummary({ accepted: [...output.accepted], errors: [...output.errors] });
      }
      setRemaining([]);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); reload(); }
  }

  return <details className="staff-panel">
    <summary>Import students</summary>
    <form className="staff-stack staff-form-top" onSubmit={(event) => void submit(event)}>
      <p>Use a CSV or Excel file with First name and Last name columns. Middle name, ID number, and Parent email are optional.</p>
      <ErrorNotice error={error} />
      <fieldset className="staff-inline-form" disabled={busy}>
        {!remaining.length && <>
          <label>Spreadsheet<input name="spreadsheet" type="file" accept=".csv,.xlsx" required /></label>
          {termId && <label>Enroll imported students<select name="classId" defaultValue="">
            <option value="">Create profiles only</option>
            {classrooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
        </>}
        <button className="staff-button">{busy ? "Importing…" : remaining.length ? "Resume import" : "Import students"}</button>
      </fieldset>
      {summary && <Notice>{summary.accepted.length} imported · {summary.errors.length} need attention.</Notice>}
      {summary && summary.errors.length > 0 && <ul className="staff-list">{summary.errors.map(({ row, message }) =>
        <li key={row} className="staff-list-row"><strong>Row {row}</strong>{message}</li>)}</ul>}
    </form>
  </details>;
}
