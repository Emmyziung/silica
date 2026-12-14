"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Button } from "../../../components/ui/button";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../../server/portal-errors";
import { ErrorNotice } from "../staff-ui";
import type { ReportSubject } from "./report-api";

export function ReportRejectionForm({ reject, subjects, version }: {
  reject: (form: FormData) => Promise<ActionResult<void>>;
  subjects: ReportSubject[];
  version: string;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [state, action, pending] = useActionState<{ error?: PortalFailure; conflictVersion?: string }, FormData>(async (_, form) => {
    const result = await reject(form);
    if (result.ok) {
      setReason("");
      setSelected([]);
      return {};
    }
    returnToSignIn(result.error);
    return { error: result.error, ...(result.error.code === "RESULT_REVISION_CONFLICT" ? { conflictVersion: version } : {}) };
  }, {});
  const stale = state.conflictVersion === version;
  const reloaded = state.conflictVersion !== undefined && !stale;
  return <details className="class-settings">
    <summary>Reject report</summary>
    <form action={action} className="staff-stack class-report-rejection">
      <ErrorNotice error={reloaded ? undefined : state.error} />
      {stale && <Button type="button" variant="outline" onClick={() => router.refresh()}>Reload report before continuing</Button>}
      {reloaded && <p role="status">Review the latest subject list before returning the report.</p>}
      <fieldset className="staff-stack" disabled={pending || stale}>
        <legend>Subjects to return for correction</legend>
        <div className="staff-checkbox-set">
          {subjects.filter(({ submitted }) => submitted).map(({ offeringId, name }) => <label key={offeringId} className="staff-checkbox">
            <input type="checkbox" name="offeringId" value={offeringId} checked={selected.includes(offeringId)} onChange={(event) => {
              const checked = event.target.checked;
              setSelected((ids) => checked ? [...ids, offeringId] : ids.filter((id) => id !== offeringId));
            }} />{name}
          </label>)}
        </div>
        <label>Reason<textarea className="class-report-reason" name="reason" rows={3} maxLength={500} required
          value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      </fieldset>
      <Button type="submit" variant="outline" className="justify-self-start" disabled={pending || stale}>{pending ? "Returning…" : "Reject report"}</Button>
    </form>
  </details>;
}
