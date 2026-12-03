"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { parentLogin, requestPasswordReset } from "../../server/auth-actions";
import { actionData } from "../../server/portal-errors";
import { ErrorNotice, Notice } from "../../staff/staff-ui";

export function ParentSignInForm() {
  const router = useRouter();
  const [recovery, setRecovery] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    setBusy(true); setError(undefined); setSent(false);
    try {
      if (recovery) {
        actionData(await requestPasswordReset(email));
        setSent(true);
      } else {
        actionData(await parentLogin(fields));
        router.replace("/parent");
      }
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <main className="staff-content staff-page"><section className="staff-panel staff-stack staff-auth-panel">
    <h1>{recovery ? "Reset parent password" : "Parent sign-in"}</h1>
    <ErrorNotice error={error} />
    {sent && <Notice>If the email matches a school account, a reset link will be sent.</Notice>}
    <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
      <label>Parent email<input type="email" name="email" autoComplete="username" required /></label>
      {!recovery && <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>}
      <button className="staff-button" disabled={busy}>{busy ? "Please wait…" : recovery ? "Send reset link" : "Sign in"}</button>
    </form>
    <button className="staff-text-button" type="button" onClick={() => { setRecovery(!recovery); setSent(false); setError(undefined); }}>{recovery ? "Back to sign-in" : "Forgot your password?"}</button>
    <Link href="/staff/sign-in">School staff sign-in</Link>
  </section></main>;
}
