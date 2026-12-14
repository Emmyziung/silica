"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../server/portal-errors";
import { ErrorNotice, Notice } from "./staff-ui";

export function ResultCorrectionForm({ request, revision, published }: {
  request: (revision: number, reason: string) => Promise<ActionResult<void>>;
  revision: number | null;
  published: boolean;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<PortalFailure>();
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState<number>();
  const needsReload = stale !== undefined && stale === revision;
  const refresh = () => {
    router.refresh();
    setFailure(undefined);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (revision === null || needsReload || pending) return;
    setPending(true);
    setFailure(undefined);
    try {
      const result = await request(revision, reason);
      if (!result.ok) {
        returnToSignIn(result.error);
        if (result.error.code === "RESULT_REVISION_CONFLICT") setStale(revision);
        setFailure(result.error);
        return;
      }
      setMessage("The assigned subject teacher can now open this correction.");
      setReason("");
    } catch (error) {
      setFailure({ status: 500, code: "STAFF_REQUEST_FAILED",
        message: error instanceof Error ? error.message : "The correction could not be opened." });
    } finally {
      setPending(false);
    }
  }

  if (revision === null && !message && !reason && !failure) return null;
  return <section className="staff-panel staff-stack" aria-labelledby="open-correction-heading">
    <h2 id="open-correction-heading">{published ? "Request a correction" : "Open late entry or correction"}</h2>
    <ErrorNotice error={failure} />
    {message && <Notice kind="success">{message}</Notice>}
    {revision === null && !message && <Notice>This case is no longer available to open. You can review the current result below.</Notice>}
    {!message && <form method="post" className="staff-stack" onSubmit={(event) => void submit(event)}>
      <label>Reason<textarea name="reason" rows={3} value={reason} required maxLength={500} disabled={pending}
        onChange={(event) => setReason(event.target.value)} /></label>
      <div className="staff-actions">
        <button className="staff-button" disabled={revision === null || pending || needsReload || !reason.trim()}>{pending ? "Opening…" : "Open case"}</button>
        {needsReload && <button className="staff-button staff-button-secondary" type="button" onClick={refresh}>Reload result</button>}
      </div>
    </form>}
  </section>;
}
