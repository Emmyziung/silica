"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { read, write } from "./staff/staff-api";
import { ErrorNotice, Notice } from "./staff/staff-ui";

type Proof = { flowId: string; flowToken: string; challengeId: string; challengeSecret: string };

export function AuthEmailPassword({ mode }: { mode: "activate" | "reset" }) {
  const once = useRef(false);
  const [proof, setProof] = useState<Proof>();
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const flowId = fragment.get("flow");
    const flowToken = fragment.get("flow_token");
    const challengeId = fragment.get("challenge");
    const challengeSecret = fragment.get("challenge_secret");
    if (flowId && flowToken && challengeId && challengeSecret) setProof({ flowId, flowToken, challengeId, challengeSecret });
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (!proof) return;
    if (password !== fields.get("confirm")) { setError(new Error("The passwords don’t match.")); return; }
    setBusy(true); setError(undefined);
    try {
      const { csrfToken } = await read<{ csrfToken: string }>("auth/csrf-token", false);
      await write(mode === "activate" ? "auth/activate-account" : "auth/recovery/reset-password", "POST", { ...proof, password }, csrfToken);
      setSaved(true); setProof(undefined);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <div className="staff-root staff-workspace"><main className="staff-content staff-page"><section className="staff-panel staff-stack staff-auth-panel">
    <h1>{mode === "activate" ? "Set up your account" : "Choose a new password"}</h1>
    <ErrorNotice error={error} />
    {saved ? <>
      <Notice kind="success">Your password is saved. You can now sign in.</Notice>
      <Link className="staff-button" href="/parent/sign-in">Parent sign-in</Link><Link href="/staff/sign-in">School staff sign-in</Link>
    </> : proof ? <form className="staff-stack" onSubmit={(event) => void submit(event)}>
      <label>New password<input name="password" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
      <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
      <button className="staff-button" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
    </form> : <Notice>{ready ? "Open the original link from your email to continue." : "Opening your link…"}</Notice>}
  </section></main></div>;
}
