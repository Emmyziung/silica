"use client";

import { useActionState } from "react";
import { prepareClassPrint } from "../server/report-card-actions";
import { returnToSignIn, type PortalFailure } from "../server/portal-errors";
import { ErrorNotice } from "../staff/staff-ui";
import { reportCardsHref } from "./card-api";

export function ClassPrintButton({ term, classId }: { term: string; classId: string }) {
  const [error, prepare, pending] = useActionState<PortalFailure | undefined, FormData>(async () => {
    const result = await prepareClassPrint(term, classId);
    if (result.ok) {
      window.location.assign(reportCardsHref(term, classId, { batch: result.data.id }));
      return undefined;
    }
    returnToSignIn(result.error);
    return result.error;
  }, undefined);
  return <form action={prepare}>
    <button className="staff-button staff-button-secondary" disabled={pending}>{pending ? "Preparing…" : "Prepare class printout"}</button>
    <ErrorNotice error={error} />
  </form>;
}
