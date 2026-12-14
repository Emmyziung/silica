"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../server/portal-errors";
import { ErrorNotice, Notice } from "../staff/staff-ui";

export function CardEditForm({ invoke, children, label }: {
  invoke: (form: FormData) => Promise<ActionResult<void>>; children: ReactNode; label: string;
}) {
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<PortalFailure>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setSaved(false);
    setError(undefined);
    try {
      const result = await invoke(form);
      if (result.ok) {
        setSaved(true);
      } else {
        returnToSignIn(result.error);
        setError(result.error);
      }
    } catch {
      setError({ status: 503, code: "STAFF_REQUEST_FAILED", message: "The save could not be confirmed. Try again." });
    } finally {
      setPending(false);
    }
  }
  return <form className="staff-stack" onSubmit={submit} method="post" onChange={() => setSaved(false)}>
    <ErrorNotice error={error} />
    {saved && <Notice kind="success">Changes saved.</Notice>}
    <fieldset className="staff-stack" disabled={pending}>{children}</fieldset>
    <div><button className="staff-button staff-button-secondary" disabled={pending} type="submit">{pending ? "Saving…" : label}</button></div>
  </form>;
}
