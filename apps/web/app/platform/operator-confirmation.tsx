"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { getPasskey } from "../lib/browser-passkeys";
import { finishOperatorStepUp, startOperatorStepUp } from "../server/operator-school-actions";
import { actionData, type ActionResult } from "../server/portal-errors";
import { ErrorNotice, Notice } from "../staff/staff-ui";

export function OperatorConfirmation({ label, children, operation }: {
  label: string; children?: ReactNode; operation: (form: FormData) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<FormData>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError(undefined); setSaved(false);
    try {
      if (pending) {
        const { challengeId, options } = actionData(await startOperatorStepUp(String(fields.get("password") ?? "")));
        actionData(await finishOperatorStepUp(challengeId, await getPasskey(options)));
        const result = await operation(pending);
        setPending(undefined);
        actionData(result);
      } else {
        const result = await operation(fields);
        if (!result.ok && ["RECENT_AUTHENTICATION_REQUIRED", "SCHOOL_APPROVAL_DENIED", "FORBIDDEN"].includes(result.error.code)) {
          setPending(fields);
          return;
        }
        actionData(result);
      }
      setSaved(true);
      router.refresh();
    } catch (problem) {
      setError(problem instanceof DOMException && problem.name === "NotAllowedError"
        ? new Error("The passkey prompt was closed or timed out. Try again when you’re ready.") : problem);
      if (typeof problem === "object" && problem && (("status" in problem && problem.status === 409) ||
        ("code" in problem && problem.code === "SCHOOL_APPROVAL_DENIED"))) router.refresh();
    } finally { setBusy(false); }
  }

  return <form className="staff-stack" method="post" key={pending ? "verify" : "action"} onSubmit={(event) => void submit(event)}>
    <ErrorNotice error={error} />
    {saved && <Notice kind="success">Saved.</Notice>}
    <fieldset className="staff-stack" disabled={busy}>
      {pending ? <>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="staff-button" type="submit">{busy ? "Verifying…" : `Verify with a passkey and ${label.toLowerCase()}`}</button>
        <button className="staff-text-button" type="button" onClick={() => { setPending(undefined); setError(undefined); }}>Cancel verification</button>
      </> : <>
        {children}
        <button className="staff-button staff-button-secondary" type="submit">{busy ? "Saving…" : label}</button>
      </>}
    </fieldset>
  </form>;
}
