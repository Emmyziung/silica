import { useState } from "react";
import type { FormEvent } from "react";
import { studentName, write } from "../staff-api";
import type { StudentProfile } from "../staff-api";
import { ErrorNotice } from "../staff-ui";

export function StudentParentAccess({ student, classroom, reload }: { student: StudentProfile; classroom: string | undefined; reload: () => void }) {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const path = `academic/students/${student.id}`;
  const status = student.guardianLink?.guardian.status;
  const displayName = studentName(student);

  async function act(action: () => Promise<unknown>) {
    setBusy(true); setError(undefined);
    try { await action(); reload(); } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parentEmail = String(new FormData(event.currentTarget).get("parentEmail")).trim() || null;
    if (status && parentEmail !== student.parentEmail && !window.confirm("Changing the email removes the current parent’s access to this student. Continue?")) return;
    void act(() => write(path, "PATCH", { parentEmail }));
  }

  return <li className="staff-list-row">
    <div><strong>{displayName}</strong><p>{[student.admissionNumber, classroom].filter(Boolean).join(" · ")}</p></div>
    <details>
      <summary>{status === "ACTIVE" ? "Parent access active" : status === "INVITED" ? "Parent invitation pending" : status ? "Parent access suspended" : student.parentEmail ? "Parent access pending approval" : "Parent email needed"}</summary>
      <div className="staff-stack staff-form-top">
        <ErrorNotice error={error} />
        <form className="staff-inline-form" onSubmit={save}>
          <label>Parent email<input type="email" maxLength={320} name="parentEmail" defaultValue={student.parentEmail ?? ""} /></label>
          <button className="staff-button staff-button-secondary" disabled={busy}>Save email</button>
        </form>
        {!status && student.parentEmail && <button className="staff-button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Allow the verified account at ${student.parentEmail} to view ${displayName}’s published results?`)) {
            void act(() => write(`${path}/guardian`, "POST", {}));
          }
        }}>Approve parent access</button>}
        {status && <button className="staff-text-button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Remove this parent’s access to ${displayName}’s results?`)) void act(() => write(`${path}/guardian`, "DELETE", {}));
        }}>Remove parent access</button>}
      </div>
    </details>
  </li>;
}
