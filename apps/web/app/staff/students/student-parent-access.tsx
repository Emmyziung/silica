"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { studentName } from "../staff-api";
import { updateParentEmail, setParentAccess } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { StudentProfile } from "../staff-api";
import { ErrorNotice } from "../staff-ui";

export function StudentParentAccess({ student, classroom, children }: { student: StudentProfile; classroom: string | undefined; children?: ReactNode }) {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const status = student.guardianLink?.guardian.status;
  const displayName = studentName(student);

  async function act(action: () => Promise<unknown>) {
    setBusy(true); setError(undefined);
    try { await action(); } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parentEmail = String(new FormData(event.currentTarget).get("parentEmail")).trim() || null;
    if (status && parentEmail !== student.parentEmail && !window.confirm("Changing the email removes the current parent’s access to this student. Continue?")) return;
    void act(async () => actionData(await updateParentEmail(student.id, parentEmail)));
  }

  return <li className="staff-list-row">
    <div><strong>{displayName}</strong><p>{[student.admissionNumber, classroom].filter(Boolean).join(" · ")}</p></div>
    <div className="staff-stack">
    <details>
      <summary>{status === "ACTIVE" ? "Parent access active" : status === "INVITED" ? "Parent invitation pending" : status ? "Parent access suspended" : student.parentEmail ? "Parent access pending approval" : "Parent email needed"}</summary>
      <div className="staff-stack staff-form-top">
        <ErrorNotice error={error} />
        <form method="post" className="staff-inline-form" onSubmit={save}>
          <label>Parent email<input type="email" maxLength={320} name="parentEmail" defaultValue={student.parentEmail ?? ""} /></label>
          <button className="staff-button staff-button-secondary" disabled={busy}>Save email</button>
        </form>
        {!status && student.parentEmail && <button className="staff-button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Allow the verified account at ${student.parentEmail} to view ${displayName}’s published results?`)) {
            void act(async () => actionData(await setParentAccess(student.id, true)));
          }
        }}>Approve parent access</button>}
        {status && <button className="staff-text-button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Remove this parent’s access to ${displayName}’s results?`)) void act(async () => actionData(await setParentAccess(student.id, false)));
        }}>Remove parent access</button>}
      </div>
    </details>
    {children}
    </div>
  </li>;
}
