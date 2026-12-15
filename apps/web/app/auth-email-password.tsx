"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { setEmailProofPassword } from "./server/auth-actions";
import { actionData } from "./server/portal-errors";
import { ErrorNotice, Notice } from "./staff/staff-ui";
import { useEmailProof } from "./lib/email-proof";
import { getPasskey } from "./lib/browser-passkeys";
import { administratorRecoveryOptions, finishAdministratorPasswordReset } from "./server/operator-auth-actions";

export function AuthEmailPassword({ mode }: { mode: "activate" | "reset" }) {
  const { proof, ready, clearProof } = useEmailProof();
  const [username, setUsername] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [method, setMethod] = useState<"password" | "PASSKEY" | "TOTP" | "RECOVERY_CODE">("password");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (!proof) return;
    if (password !== fields.get("confirm")) { setError(new Error("The passwords don’t match.")); return; }
    setBusy(true); setError(undefined);
    try {
      if (method === "password") setUsername(actionData(await setEmailProofPassword(mode, proof, fields)).username);
      else {
        let factor: Parameters<typeof finishAdministratorPasswordReset>[2];
        if (method === "PASSKEY") {
          const { challengeId, options } = actionData(await administratorRecoveryOptions(proof, "school"));
          factor = { challengeId, response: await getPasskey(options) };
        } else factor = { method, code: String(fields.get("code") ?? "") };
        actionData(await finishAdministratorPasswordReset(proof, fields, factor, "school"));
      }
      setSaved(true); clearProof();
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <div className="staff-root staff-workspace"><main className="staff-content staff-page"><section className="staff-panel staff-stack staff-auth-panel">
    <h1>{mode === "activate" ? "Set up your account" : "Choose a new password"}</h1>
    <ErrorNotice error={error} />
    {saved ? <>
      <Notice kind="success">Your password is saved. You can now sign in.</Notice>
      {username && <p>Your school username is <strong>{username}</strong>.</p>}
      {username ? <Link className="staff-button" href="/student/sign-in">Student sign-in</Link> : <>
        <Link className="staff-button" href="/parent/sign-in">Parent sign-in</Link>
        <Link href="/student/sign-in">Student sign-in</Link><Link href="/staff/sign-in">School staff sign-in</Link>
      </>}
    </> : proof ? <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
      {mode === "reset" && <label>Account verification<select value={method}
        disabled={busy} onChange={(event) => setMethod(event.target.value as typeof method)}>
        <option value="password">Email link for teachers, parents, and students</option>
        <option value="PASSKEY">School administrator passkey</option>
        <option value="TOTP">School administrator authenticator app</option>
        <option value="RECOVERY_CODE">School administrator recovery code</option>
      </select></label>}
      <label>New password<input name="password" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
      <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
      {(method === "TOTP" || method === "RECOVERY_CODE") && <label>{method === "TOTP" ? "Authenticator code" : "Recovery code"}
        <input name="code" autoComplete="off" maxLength={160} required /></label>}
      <button className="staff-button" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
    </form> : <Notice>{ready ? "Open the original link from your email to continue." : "Opening your link…"}</Notice>}
  </section></main></div>;
}
