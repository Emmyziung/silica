"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { setImportState } from "../../server/import-actions";
import { ActionButton } from "../action-button";
import type { ImportJob } from "./import-types";

export function ImportJobControls({ job }: { job: ImportJob }) {
  const router = useRouter();
  const running = job.status === "QUEUED" || job.status === "RUNNING";
  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 2500);
    return () => window.clearInterval(interval);
  }, [router, running]);
  const retryable = job.status === "FAILED" && job.expiresAt !== null && Date.parse(job.expiresAt) > Date.now();
  const cancellable = running || job.status === "STAGING" || retryable;
  return <div className="staff-actions">
    {job.status === "STAGING" && job.stagedRows === job.expectedRows &&
      <ActionButton className="staff-button" label="Start import" invoke={setImportState.bind(null, job.id, "start")} />}
    {retryable && <ActionButton className="staff-button" label="Retry remaining rows" invoke={setImportState.bind(null, job.id, "retry")} />}
    {cancellable && <ActionButton label="Cancel remaining rows" className="staff-button staff-button-secondary"
      invoke={setImportState.bind(null, job.id, "cancel")} />}
    <button className="staff-text-button" type="button" onClick={() => router.refresh()}>Refresh status</button>
  </div>;
}
