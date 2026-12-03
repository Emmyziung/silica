"use client";

import { useActionState } from "react";
import { Button } from "../../../components/ui/button";
import { returnToSignIn, type ActionResult, type PortalFailure } from "../../server/portal-errors";
import { ErrorNotice } from "../staff-ui";
import type { ReportSubject } from "./report-api";

export function ReportRejectionForm({ reject, subjects }: {
  reject: (form: FormData) => Promise<ActionResult<void>>;
  subjects: ReportSubject[];
}) {
  const [error, action, pending] = useActionState<PortalFailure | undefined, FormData>(async (_, form) => {
    const result = await reject(form);
    if (result.ok) return;
    returnToSignIn(result.error);
    return result.error;
  }, undefined);
  return <details className="class-settings">
    <summary>Reject report</summary>
    <form action={action} className="staff-stack class-report-rejection">
      <ErrorNotice error={error} />
      <fieldset className="staff-stack" disabled={pending}>
        <legend>Subjects to return for correction</legend>
        <div className="staff-checkbox-set">
          {subjects.filter(({ submitted }) => submitted).map(({ offeringId, name }) => <label key={offeringId} className="staff-checkbox">
            <input type="checkbox" name="offeringId" value={offeringId} />{name}
          </label>)}
        </div>
        <label>Reason<textarea className="class-report-reason" name="reason" rows={3} maxLength={500} required /></label>
      </fieldset>
      <Button type="submit" variant="outline" className="justify-self-start" disabled={pending}>{pending ? "Returning…" : "Reject report"}</Button>
    </form>
  </details>;
}
