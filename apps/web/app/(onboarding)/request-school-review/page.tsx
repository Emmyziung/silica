"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { actionData } from "../../server/portal-errors";
import { submitSchoolReopening } from "../../server/school-registration-actions";
import { ErrorNotice, Notice } from "../../staff/staff-ui";

export default function RequestSchoolReview() {
  const opened = useRef(false);
  const [token, setToken] = useState<string>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const received = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (received && /^[A-Za-z0-9_-]{43}$/u.test(received)) setToken(received);
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(undefined);
    try {
      actionData(await submitSchoolReopening(token, form));
      setToken(undefined);
      setSent(true);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>{sent ? "Review request sent" : "Request another review"}</h1>
    <ErrorNotice error={error} />
    {sent ? <Notice>We’ll email you when an operator responds to your request.</Notice> : token ?
      <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
        <label>What changed?<textarea name="note" rows={4} maxLength={1000} required /></label>
        <button className="staff-button" disabled={busy}>{busy ? "Sending…" : "Send review request"}</button>
      </form> : <Notice>{ready ? "Open the link from your rejection email." : "Opening your link…"}</Notice>}
    {!sent && <Link href="/school-email?kind=decision">Resend the decision email</Link>}
  </section>;
}
