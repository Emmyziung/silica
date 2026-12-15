"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createPasskey, getPasskey } from "../lib/browser-passkeys";
import { finishOperatorEnrollment, finishOperatorSignIn, operatorEnrollmentOptions, operatorSignInOptions,
  startOperatorSignIn } from "../server/operator-auth-actions";
import { actionData } from "../server/portal-errors";
import { ErrorNotice, Notice } from "../staff/staff-ui";

export function OperatorAuthForm({ enrollment }: { enrollment: boolean }) {
  const router = useRouter();
  const [factor, setFactor] = useState<{ canRecover: boolean }>();
  const [second, setSecond] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [destination, setDestination] = useState("/platform/sign-in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setBusy(true);
    setError(undefined);
    try {
      if (!enrollment && !factor) {
        setFactor(actionData(await startOperatorSignIn(form)));
        return;
      }
      const result = enrollment ? await enroll(form) : await signIn(form);
      if (result.status === "ADDITIONAL_PASSKEY_REQUIRED") {
        setSecond(true);
        return;
      }
      const next = result.status === "AUTHENTICATED" ? "/platform" : "/platform/sign-in";
      if (result.recoveryCodes?.length) {
        setRecoveryCodes(result.recoveryCodes);
        setDestination(next);
      } else {
        router.replace(next);
      }
    } catch (problem) {
      setError(problem instanceof DOMException && problem.name === "NotAllowedError"
        ? new Error("The passkey prompt was closed or timed out. Try again when you’re ready.") : problem);
    } finally {
      setBusy(false);
    }
  }

  async function enroll(form: FormData) {
    const name = String(form.get("name") ?? "");
    const token = second ? undefined : String(form.get("token") ?? "");
    const { challengeId, options } = actionData(await operatorEnrollmentOptions(name, token));
    return actionData(await finishOperatorEnrollment(name, challengeId, await createPasskey(options)));
  }

  async function signIn(form: FormData) {
    if (form.get("method") === "recovery") {
      return actionData(await finishOperatorSignIn({ code: String(form.get("code") ?? "") }));
    }
    const { challengeId, options } = actionData(await operatorSignInOptions());
    return actionData(await finishOperatorSignIn({ challengeId, response: await getPasskey(options) }));
  }

  return <section className="staff-panel staff-stack staff-auth-panel">
    <h1>{recoveryCodes ? "Save your recovery codes" : enrollment ? "Enroll operator passkeys" : "Operator sign-in"}</h1>
    <ErrorNotice error={error} />
    {recoveryCodes ? <>
      <Notice>Store these single-use codes somewhere secure. They are shown once.</Notice>
      <ul>{recoveryCodes.map((code) => <li key={code}><code>{code}</code></li>)}</ul>
      <button className="staff-button" onClick={() => router.replace(destination)}>I saved my codes</button>
    </> : <form method="post" key={enrollment ? String(second) : String(Boolean(factor))}
      className="staff-stack" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="staff-stack">
        {enrollment ? <>
          {!second && <label>Enrollment token<input name="token" type="password" autoComplete="off" required /></label>}
          {second && <Notice>First passkey saved. Enroll a second passkey to finish.</Notice>}
          <label>Passkey name<input name="name" defaultValue={second ? "Backup passkey" : "Primary passkey"} maxLength={80} required /></label>
          <button className="staff-button">{busy ? "Waiting for passkey…" : "Enroll passkey"}</button>
        </> : factor ? <>
          <button className="staff-button">{busy ? "Verifying…" : "Use passkey"}</button>
          {factor.canRecover && <><label>Recovery code<input name="code" autoComplete="off" /></label>
            <button className="staff-button staff-button-secondary" name="method" value="recovery">Use recovery code</button></>}
          <button type="button" className="staff-button staff-button-secondary" onClick={() => { setFactor(undefined); setError(undefined); }}>Start again</button>
        </> : <>
          <label>Email<input type="email" name="email" autoComplete="username" required /></label>
          <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
          <button className="staff-button">{busy ? "Checking…" : "Continue"}</button>
        </>}
      </fieldset>
    </form>}
    {!recoveryCodes && (enrollment ? <Link href="/platform/sign-in">Back to sign-in</Link> : <>
      <Link href="/platform/recover">Recover operator account</Link>
      <Link href="/platform/enroll">Enroll with an operator token</Link>
    </>)}
  </section>;
}
