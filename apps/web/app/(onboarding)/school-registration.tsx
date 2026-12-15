"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useEmailProof } from "../lib/email-proof";
import { registerSchool, resendSchoolEmail, verifySchoolEmail } from "../server/school-registration-actions";
import { actionData } from "../server/portal-errors";
import { ErrorNotice, Notice } from "../staff/staff-ui";

function SchoolAddress() {
  return <label>School address <span>Use lowercase letters, numbers, or hyphens.</span>
    <input name="slug" pattern="[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?" maxLength={63} autoCapitalize="none" required />
  </label>;
}

export function SchoolRegistrationForm() {
  const [timezone, setTimezone] = useState("Africa/Lagos");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(undefined);
    try {
      actionData(await registerSchool(form));
      setSent(true);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>{sent ? "Check your email" : "Register your school"}</h1>
    <ErrorNotice error={error} />
    {sent ? <Notice>Open the verification email sent to your school administrator to continue.</Notice> :
      <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="staff-stack">
          <label>School name<input name="name" minLength={2} maxLength={160} required /></label>
          <SchoolAddress />
          <label>School timezone <span>Enter a timezone such as Africa/Lagos.</span><input name="timezone" value={timezone}
            onChange={(event) => setTimezone(event.target.value)} maxLength={64} required /></label>
          <label>Administrator email<input name="email" type="email" autoComplete="username" maxLength={320} required /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
          <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
          <button className="staff-button">{busy ? "Submitting…" : "Register school"}</button>
        </fieldset>
      </form>}
    <Link href="/school-email">Resend an email</Link>
  </section>;
}

export function SchoolVerification() {
  const { proof, ready, clearProof } = useEmailProof();
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function verify() {
    if (!proof) return;
    setBusy(true); setError(undefined);
    try {
      actionData(await verifySchoolEmail(proof));
      clearProof();
      setVerified(true);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>{verified ? "Application pending review" : "Verify your school email"}</h1>
    <ErrorNotice error={error} />
    {verified ? <Notice>Your email is verified. We’ll email you when an operator makes a decision.</Notice> :
      proof ? <button className="staff-button" disabled={busy} onClick={() => void verify()}>{busy ? "Verifying…" : "Verify email"}</button> :
        <Notice>{ready ? "Open the link from your verification email." : "Opening your link…"}</Notice>}
    <Link href={verified ? "/school-email?kind=decision" : "/school-email"}>{verified ? "Resend a decision email" : "Request a new verification link"}</Link>
  </section>;
}

export function SchoolResend({ initial }: { initial: "verification" | "decision" }) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(undefined); setSent(false);
    try {
      actionData(await resendSchoolEmail(form, form.get("kind") === "decision" ? "decision" : "verification"));
      setSent(true);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>Resend a school email</h1>
    <ErrorNotice error={error} />
    {sent && <Notice>If the details match and an email is available, we’ll send it to the registered address.</Notice>}
    <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="staff-stack">
        <label>Email to resend<select name="kind" defaultValue={initial}>
          <option value="verification">Verification link</option><option value="decision">Application decision</option>
        </select></label>
        <SchoolAddress />
        <label>Administrator email<input name="email" type="email" autoComplete="email" maxLength={320} required /></label>
        <button className="staff-button">{busy ? "Sending…" : "Resend email"}</button>
      </fieldset>
    </form>
  </section>;
}
