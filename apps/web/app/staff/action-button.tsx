"use client";

import { useActionState } from "react";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../server/portal-errors";
import { ErrorNotice, Notice } from "./staff-ui";

export function ActionButton({ invoke, label, pendingLabel, success, className, disabled }: {
  invoke: () => Promise<ActionResult<unknown>>; label: string; pendingLabel?: string;
  success?: string; className: string; disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<{ error?: PortalFailure; saved?: boolean }, FormData>(async () => {
    const result = await invoke();
    if (result.ok) return { saved: true };
    returnToSignIn(result.error);
    return { error: result.error };
  }, {});
  return <form action={action}>
    <button className={className} disabled={disabled || pending}>{pending ? pendingLabel ?? "Saving…" : label}</button>
    <ErrorNotice error={state.error} />
    {state.saved && success && <Notice kind="success">{success}</Notice>}
  </form>;
}
