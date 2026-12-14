"use client";

import { useRef, useState, type FormEvent } from "react";
import { manageStaffAccount } from "../../../server/staff-user-actions";
import { returnToSignIn } from "../../../server/portal-errors";
import { formatDate } from "../../staff-api";
import { ErrorNotice, Notice } from "../../staff-ui";
import { StaffStepUp } from "./staff-step-up";
import { roleName, statusName, type StaffAccountAction, type StaffRole, type StaffUser } from "./staff-user-data";
import styles from "./staff-users.module.css";

const successMessage = {
  invite: "Invitation queued.",
  resend: "A new invitation email was queued.",
  role: "Account role updated.",
  suspend: "Account suspended.",
};

export function StaffUserControls({ users, timezone, currentUserId }: { users: StaffUser[]; timezone: string; currentUserId: string }) {
  const [recipientRole, setRecipientRole] = useState<StaffRole>("TEACHER");
  const [pending, setPending] = useState<StaffAccountAction>();
  const [roleEditor, setRoleEditor] = useState<string>();
  const invitationForm = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");

  async function run(action: StaffAccountAction, verified = false) {
    setBusy(true);
    setError(undefined);
    setMessage("");
    try {
      const response = await manageStaffAccount(action);
      if (!response.ok) {
        returnToSignIn(response.error);
        if (response.error.code === "RECENT_AUTHENTICATION_REQUIRED" && !verified) setPending(action);
        else setError(response.error);
        return;
      }
      if (action.kind === "invite") invitationForm.current?.reset();
      if (action.kind === "role") setRoleEditor(undefined);
      setMessage(successMessage[action.kind]);
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run({ kind: "invite", role: recipientRole, email: String(fields.get("email") ?? ""), displayName: String(fields.get("displayName") ?? "") });
  }

  function changeRole(event: FormEvent<HTMLFormElement>, user: StaffUser) {
    event.preventDefault();
    const nextRole = user.role === "TEACHER" ? "SCHOOL_ADMIN" : "TEACHER";
    const displayName = String(new FormData(event.currentTarget).get("displayName") ?? "");
    const warning = nextRole === "SCHOOL_ADMIN" ? " They’ll need to set up multi-factor authentication at their next sign-in." :
      " Their administrator access and enrolled administrator verification methods will be removed.";
    if (window.confirm(`Change ${user.email} to ${roleName[nextRole]}? Active sessions will be signed out.${warning}`)) {
      void run({ kind: "role", role: nextRole, userId: user.id, displayName });
    }
  }

  const locked = busy || Boolean(pending);
  return <>
    <ErrorNotice error={error} />
    {message && <Notice kind="success">{message}</Notice>}
    {busy && <p role="status">Saving account change…</p>}
    <form className="staff-stack" id="invite-staff" method="post" onSubmit={invite} ref={invitationForm} tabIndex={-1}>
      <h3>Invite a staff member</h3>
      <fieldset className="staff-form-grid" disabled={locked}>
        <label>Role<select value={recipientRole} onChange={(event) => setRecipientRole(event.target.value === "SCHOOL_ADMIN" ? "SCHOOL_ADMIN" : "TEACHER")}>
          <option value="TEACHER">Teacher</option><option value="SCHOOL_ADMIN">School administrator</option>
        </select></label>
        <label>Email address<input type="email" name="email" maxLength={320} required /></label>
        {recipientRole === "TEACHER" && <label>Display name<input name="displayName" maxLength={100} required /></label>}
      </fieldset>
      <div className="staff-actions"><button className="staff-button" disabled={locked}>Send invitation</button></div>
    </form>

    {users.length === 0 ? <Notice>No staff accounts match the selected filters.</Notice> :
      <ul className="staff-list">{users.map((user) => <li key={user.id} className={`staff-list-row ${styles.account}`}>
        <div className={`staff-stack ${styles.identity}`}>
          <div><strong>{user.academicStaff?.displayName ?? user.email}{currentUserId === user.id ? " (you)" : ""}</strong>
            {user.academicStaff && <p>{user.email}</p>}</div>
          <dl className={styles.accountFields}>
            <div><dt>Role</dt><dd>{roleName[user.role]}</dd></div>
            <div><dt>Status</dt><dd>{statusName[user.status]}</dd></div>
            {user.username && <div><dt>Username</dt><dd>{user.username}</dd></div>}
            <div><dt>Created</dt><dd>{formatDate(user.createdAt, timezone)}</dd></div>
            <div><dt>Last sign-in</dt><dd>{user.lastLoginAt ? formatDate(user.lastLoginAt, timezone) : "Never"}</dd></div>
          </dl>
        </div>
        {user.status !== "SUSPENDED" && <div className="staff-stack">
          <div className="staff-actions">
            {user.status === "INVITED" && <button type="button" className="staff-button staff-button-secondary" disabled={locked}
              onClick={() => void run({ kind: "resend", userId: user.id })}>Resend invitation</button>}
            {user.status === "ACTIVE" && <button type="button" className="staff-button staff-button-secondary" disabled={locked}
              onClick={() => { setRoleEditor(roleEditor === user.id ? undefined : user.id); setError(undefined); }}>Change role</button>}
            <button type="button" className="staff-button staff-button-secondary" disabled={locked} onClick={() => {
              if (window.confirm(`Suspend ${user.email}? Existing sessions and pending sign-in links will be revoked.`)) {
                void run({ kind: "suspend", userId: user.id });
              }
            }}>Suspend</button>
          </div>
          {roleEditor === user.id && <form method="post" className="staff-stack" onSubmit={(event) => changeRole(event, user)}>
            {user.role === "SCHOOL_ADMIN" && !user.academicStaff && <label>New teaching profile name
              <input name="displayName" maxLength={100} required autoFocus disabled={locked} />
            </label>}
            <div className="staff-actions">
              <button className="staff-button" disabled={locked}>{user.role === "SCHOOL_ADMIN" ? "Change to teacher" : "Change to school administrator"}</button>
              <button type="button" className="staff-text-button" disabled={locked} onClick={() => setRoleEditor(undefined)}>Cancel</button>
            </div>
          </form>}
        </div>}
      </li>)}</ul>}

    {pending && <StaffStepUp onCancel={() => setPending(undefined)} onVerified={async () => {
      await run(pending, true);
      setPending(undefined);
    }} />}
  </>;
}
