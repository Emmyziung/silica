import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { entryPath, read, studentName, write } from "../staff-api";
import type { Student } from "../staff-api";
import { ErrorNotice, Notice, useResource } from "../staff-ui";

type Contact = { id: string; student: Student & { parentEmail: string | null } };

export function ClassContacts({ termId, classId, onSaved }: { termId: string; classId: string; onSaved?: () => void }) {
  const path = `${entryPath(termId)}/classes/${classId}/contacts`;
  const load = useCallback(() => read<Contact[]>(path), [path]);
  const { data, error, reload } = useResource(load);
  const [actionError, setActionError] = useState<unknown>();
  const [busy, setBusy] = useState<string>();

  async function save(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const parentEmail = String(new FormData(event.currentTarget).get("parentEmail")).trim() || null;
    setBusy(id); setActionError(undefined);
    try { await write(`${path}/${id}`, "PUT", { parentEmail }); reload(); onSaved?.(); }
    catch (problem) { setActionError(problem); }
    finally { setBusy(undefined); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Parent emails</h2>
    <ErrorNotice error={actionError ?? error} />
    {data?.length === 0 && <Notice>No students are enrolled in this class.</Notice>}
    {data && <ul className="staff-list">{data.map(({ id, student }) => <li className="staff-list-row" key={id}>
      <div><strong>{studentName(student)}</strong><p>{student.admissionNumber}{!student.parentEmail ? " · Email needed for parent access" : ""}</p></div>
      <form className="staff-inline-form" onSubmit={(event) => void save(event, id)}>
        <label>Parent email<input name="parentEmail" type="email" maxLength={320} defaultValue={student.parentEmail ?? ""} /></label>
        <button className="staff-button staff-button-secondary" disabled={Boolean(busy)}>{busy === id ? "Saving…" : "Save email"}</button>
      </form>
    </li>)}</ul>}
  </section>;
}
