"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { actionData } from "../../server/portal-errors";
import { setStudentAccount } from "../../server/student-lifecycle-actions";
import { studentName, type StudentProfile } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

export function StudentAccountAccess({ student }: { student: StudentProfile }) {
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"invite" | "link">("invite");
  const account = student.user;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    const operation = fields.get("operation");
    if (operation === "revoke" && !window.confirm(`Remove this student account’s access to ${studentName(student)}’s results?`)) return;
    setBusy(true); setError(undefined); setMessage("");
    try {
      actionData(await setStudentAccount(student.id, fields));
      if (operation === "invite" || operation === "resend") setMessage("Activation email queued.");
      if (operation === "link") setMessage("Student account linked.");
      if (operation === "revoke") setMessage("Student access removed.");
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  return <details>
    <summary>{account ? "Student account" : "Set up student access"}</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {message && <Notice kind="success">{message}</Notice>}
      {account ? <>
        <p>{account.username ?? "Linked account"} · {account.status === "INVITED" ? "Activation pending" : account.status === "ACTIVE" && account.role === "STUDENT" ? "Active" : "Access unavailable"}</p>
        <form method="post" className="staff-actions" onSubmit={submit}>
          {account.status === "INVITED" && account.role === "STUDENT" &&
            <button className="staff-button staff-button-secondary" name="operation" value="resend" disabled={busy}>Resend activation</button>}
          <button className="staff-text-button" name="operation" value="revoke" disabled={busy}>Remove student access</button>
        </form>
      </> : !student.archivedAt && <form method="post" className="staff-stack" onSubmit={submit}>
        <label>Account setup<select value={mode} onChange={(event) => setMode(event.target.value === "link" ? "link" : "invite")}>
          <option value="invite">Invite a new student account</option><option value="link">Link an existing student account</option>
        </select></label>
        <input type="hidden" name="operation" value={mode} />
        <label>Student email<input type="email" name="email" maxLength={320} required /></label>
        {mode === "invite" && <label>School username<input name="username" minLength={3} maxLength={64}
          pattern="[A-Za-z0-9][A-Za-z0-9._\x2d]{2,63}" title="Use letters, numbers, periods, underscores, or hyphens." required /></label>}
        <button className="staff-button" disabled={busy}>{mode === "invite" ? "Send invitation" : "Link account"}</button>
      </form>}
    </div>
  </details>;
}
