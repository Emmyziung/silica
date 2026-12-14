"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../server/portal-errors";
import { ErrorNotice, Notice } from "./staff-ui";

export function ActionButton({ invoke, label, pendingLabel, success, className, disabled, reviewVersion, conflictCode = "RESULT_REVISION_CONFLICT" }: {
  invoke: () => Promise<ActionResult<unknown>>; label: string; pendingLabel?: string;
  success?: string; className: string; disabled?: boolean; reviewVersion?: string; conflictCode?: string;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<{ error?: PortalFailure; saved?: boolean; conflictedVersion?: string }, FormData>(async () => {
    const result = await invoke();
    if (result.ok) return { saved: true };
    returnToSignIn(result.error);
    return { error: result.error, ...(reviewVersion && result.error.code === conflictCode ? { conflictedVersion: reviewVersion } : {}) };
  }, {});
  const stale = state.conflictedVersion !== undefined && state.conflictedVersion === reviewVersion;
  const reloaded = state.conflictedVersion !== undefined && !stale;
  return <form action={action}>
    <button className={className} disabled={disabled || pending || stale}>{pending ? pendingLabel ?? "Saving…" : label}</button>
    <ErrorNotice error={reloaded ? undefined : state.error} />
    {stale && <button type="button" className="staff-button staff-button-secondary" onClick={() => router.refresh()}>Reload report before continuing</button>}
    {reloaded && <p role="status">The report changed. Review the latest version before trying again.</p>}
    {state.saved && success && <Notice kind="success">{success}</Notice>}
  </form>;
}
