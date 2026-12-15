"use client";

import { useState, type FormEvent } from "react";
import { getMarksTemplate } from "../../server/marks-template";
import { actionData } from "../../server/portal-errors";
import type { AssessmentComponent } from "../staff-api";
import { ErrorNotice } from "../staff-ui";
import { ImportReview } from "./import-review";
import { downloadMarksTemplate, readMarksSpreadsheet } from "./marks-spreadsheet";

export function MarksImport({ termId, offeringId }: { termId: string; offeringId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [review, setReview] = useState<Awaited<ReturnType<typeof readMarksSpreadsheet>>>();
  const [format, setFormat] = useState<AssessmentComponent[]>();

  async function template() {
    setBusy(true); setError(undefined);
    try {
      const { roster, assessment } = actionData(await getMarksTemplate(termId, offeringId, true));
      setFormat(assessment.components);
      await downloadMarksTemplate(offeringId, roster, assessment.components);
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  async function parse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("spreadsheet");
    if (!(file instanceof File) || !file.name) return;
    setBusy(true); setError(undefined);
    try {
      const components = format ?? actionData(await getMarksTemplate(termId, offeringId, false)).assessment.components;
      setReview(await readMarksSpreadsheet(file, offeringId, components));
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  return <details className="staff-panel">
    <summary>Import marks</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {review ? <ImportReview target={{ kind: "MARKS", termId, offeringId }} rows={review.rows} issues={review.issues}
        reset={() => { setReview(undefined); setFormat(undefined); }}>
        {review.display.size > 0 && <details><summary>Spreadsheet values · first {Math.min(review.display.size, 20)} rows</summary>
          <ul className="staff-list">{[...review.display].slice(0, 20).map(([number, { name, entered }]) =>
            <li key={number}>Row {number} · {name} · {entered}</li>)}</ul>
        </details>}
      </ImportReview> : <>
        <button className="staff-button staff-button-secondary" type="button" disabled={busy} onClick={() => void template()}>Download marks template</button>
        <form className="staff-inline-form" method="post" onSubmit={(event) => void parse(event)}>
          <label>Completed spreadsheet<input name="spreadsheet" type="file" accept=".csv,.xlsx" required /></label>
          <button className="staff-button" disabled={busy}>{busy ? "Reading…" : "Review spreadsheet"}</button>
        </form>
        <p>Leave a score blank to keep the student’s existing mark.</p>
      </>}
    </div>
  </details>;
}
