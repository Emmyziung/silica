"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { createImport, previewImport, setImportState, stageImportRows } from "../../server/import-actions";
import { actionData } from "../../server/portal-errors";
import { ErrorNotice, Notice } from "../staff-ui";
import { downloadSpreadsheet } from "./spreadsheet";
import { importPage, type ImportIssue, type ImportRow, type ImportTarget } from "./import-types";

const chunkSize = 15;

export function ImportReview({ target, rows, issues, children, reset }: {
  target: ImportTarget; rows: ImportRow[]; issues: ImportIssue[]; children?: ReactNode; reset: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ accepted: ImportRow[]; issues: ImportIssue[] }>();
  const [staged, setStaged] = useState(0);
  const jobId = useRef<string | null>(null);

  async function review() {
    setBusy(true); setError(undefined);
    try {
      const next = { accepted: [] as ImportRow[], issues: [...issues] };
      for (let start = 0; start < rows.length; start += chunkSize) {
        const batch = rows.slice(start, start + chunkSize);
        const results = actionData(await previewImport(target, batch));
        const rejected = new Map(results.filter(({ error }) => error !== null).map(({ number, error }) => [number, error]));
        for (const row of batch) {
          const issue = rejected.get(row.number);
          if (issue) next.issues.push({ number: row.number, message: issue.message });
          else next.accepted.push(row);
        }
      }
      setPreview({ ...next, issues: next.issues.sort((a, b) => a.number - b.number) });
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview?.accepted.length) return;
    setBusy(true); setError(undefined);
    jobId.current ??= crypto.randomUUID();
    const id = jobId.current;
    try {
      const job = actionData(await createImport(target, id, preview.accepted.length));
      if (job.status === "STAGING") {
        for (let start = 0; start < preview.accepted.length; start += chunkSize) {
          const result = actionData(await stageImportRows(id, preview.accepted.slice(start, start + chunkSize)));
          setStaged(result.stagedRows);
        }
        actionData(await setImportState(id, "start"));
      }
      router.push(importPage + "/" + id);
    } catch (problem) {
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  return <div className="staff-stack">
    <ErrorNotice error={error} />
    {preview ? <>
      <Notice>{preview.accepted.length} ready to save · {preview.issues.length} need attention</Notice>
      {preview.issues.length > 0 && <details open><summary>Rows to fix in the spreadsheet</summary><ul className="staff-list">
        {preview.issues.map(({ number, message }) => <li key={number}>Row {number} · {message}</li>)}
      </ul><button className="staff-text-button" type="button" onClick={() => void downloadSpreadsheet("import-row-errors",
        [["Row", "Issue"], ...preview.issues.map(({ number, message }) => [number, message])]).catch(setError)}>Download row errors</button></details>}
      {children}
      {staged > 0 && <p role="status">{staged} of {preview.accepted.length} rows queued for processing after confirmation.</p>}
      <div className="staff-actions">
        {preview.accepted.length > 0 && <button className="staff-button" disabled={busy} type="button" onClick={() => void confirm()}>
          {busy ? "Preparing import…" : jobId.current ? "Resume preparing import" : "Confirm and save valid rows"}
        </button>}
        {jobId.current ? <Link href={importPage + "/" + jobId.current}>Open import job</Link> :
          <button className="staff-text-button" type="button" onClick={reset} disabled={busy}>Choose another spreadsheet</button>}
      </div>
    </> : <div className="staff-actions">
      <button className="staff-button" disabled={busy} type="button" onClick={() => void review()}>{busy ? "Checking rows…" : "Validate spreadsheet"}</button>
      <button className="staff-text-button" type="button" disabled={busy} onClick={reset}>Choose another spreadsheet</button>
    </div>}
  </div>;
}
