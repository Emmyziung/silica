"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { getPasskey } from "../lib/browser-passkeys";
import { useEmailProof } from "../lib/email-proof";
import { administratorRecoveryOptions, finishAdministratorPasswordReset, requestOperatorPasswordReset } from "../server/operator-auth-actions";
import { actionData } from "../server/portal-errors";
import { ErrorNotice, Notice } from "../staff/staff-ui";

export function OperatorRecovery({ mode }: { mode: "request" | "reset" }) {
  const { proof, ready, clearProof } = useEmailProof();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [useCode, setUseCode] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError(undefined);
    try {
      if (mode === "request") {
        actionData(await requestOperatorPasswordReset(String(fields.get("email") ?? "")));
      } else if (proof) {
        if (fields.get("password") !== fields.get("confirm")) throw new Error("The passwords don’t match.");
        let factor: Parameters<typeof finishAdministratorPasswordReset>[2];
        if (useCode) factor = { method: "RECOVERY_CODE", code: String(fields.get("code") ?? "") };
        else {
          const { challengeId, options } = actionData(await administratorRecoveryOptions(proof, "platform"));
          factor = { challengeId, response: await getPasskey(options) };
        }
        actionData(await finishAdministratorPasswordReset(proof, fields, factor, "platform"));
        clearProof();
      }
      setSent(true);
    } catch (problem) { setError(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>{mode === "request" ? "Recover your operator account" : "Reset your operator password"}</h1>
    <ErrorNotice error={error} />
    {sent ? <Notice>{mode === "request" ? "If an account is eligible, we’ll email a recovery link." : "Your password has been reset. Sign in again to continue."}</Notice> :
      mode === "request" || proof ? <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="staff-stack">
          {mode === "request" ? <label>Email<input name="email" type="email" autoComplete="username" maxLength={320} required /></label> : <>
            <label>New password<input name="password" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
            <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>
            {useCode && <label>Recovery code<input name="code" autoComplete="off" required /></label>}
          </>}
          <button className="staff-button">{busy ? "Please wait…" : mode === "request" ? "Email recovery link" :
            useCode ? "Verify code and reset password" : "Use passkey and reset password"}</button>
          {mode === "reset" && <button className="staff-text-button" type="button" onClick={() => setUseCode(!useCode)}>
            {useCode ? "Use a passkey instead" : "Use a recovery code instead"}
          </button>}
        </fieldset>
      </form> : <Notice>{ready ? "Open the original recovery email to continue." : "Opening your link…"}</Notice>}
    {mode === "reset" && !sent && <Link href="/platform/recover">Request a new recovery link</Link>}
    <Link href="/platform/sign-in">Back to operator sign-in</Link>
  </section>;
}
