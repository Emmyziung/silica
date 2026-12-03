"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { studentName } from "../staff-api";
import { updateClassContact } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Student } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

export type Contact = { id: string; student: Student & { parentEmail: string | null } };

export function ClassContacts({ termId, classId, contacts }: { termId: string; classId: string; contacts: Contact[] }) {
  const [actionError, setActionError] = useState<unknown>();
  const [busy, setBusy] = useState<string>();

  async function save(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const parentEmail = String(new FormData(event.currentTarget).get("parentEmail")).trim() || null;
    setBusy(id); setActionError(undefined);
    try { actionData(await updateClassContact(termId, classId, id, parentEmail)); }
    catch (problem) { setActionError(problem); }
    finally { setBusy(undefined); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Parent emails</h2>
    <ErrorNotice error={actionError} />
    {contacts.length === 0 && <Notice>No students are enrolled in this class.</Notice>}
    <ul className="staff-list">{contacts.map(({ id, student }) => <li className="staff-list-row" key={id}>
      <div><strong>{studentName(student)}</strong><p>{student.admissionNumber}{!student.parentEmail ? " · Email needed for parent access" : ""}</p></div>
      <form method="post" className="staff-inline-form" onSubmit={(event) => void save(event, id)}>
        <label>Parent email<input name="parentEmail" type="email" maxLength={320} defaultValue={student.parentEmail ?? ""} /></label>
        <button className="staff-button staff-button-secondary" disabled={Boolean(busy)}>{busy === id ? "Saving…" : "Save email"}</button>
      </form>
    </li>)}</ul>
  </section>;
}
