import Link from "next/link";
import { read } from "../../../../server/express";
import { pageData, pageNumber, staffContext } from "../../../../server/session";
import { ImportJobControls } from "../../../imports/import-job-controls";
import { importApi, importName, importPage, importStatusName, type ImportJobDetail } from "../../../imports/import-types";
import { formatDate } from "../../../staff-api";
import { Notice, PageControls } from "../../../staff-ui";

export default async function ImportJobPage({ params, searchParams }: {
  params: Promise<{ jobId: string }>; searchParams: Promise<{ page?: string }>;
}) {
  const [{ jobId }, search] = await Promise.all([params, searchParams]);
  const page = pageNumber(search.page);
  const { school } = await pageData("staff", staffContext);
  const job = await pageData("staff", () => read<ImportJobDetail>(importApi + "/" + encodeURIComponent(jobId) + "?page=" + page));
  const finished = job.savedRows + job.rejectedRows;
  const ended = job.status === "CANCELLED" || job.status === "EXPIRED";
  const remaining = job.expectedRows - finished;
  return <div className="staff-stack staff-page">
    <Link href={importPage} className="staff-back">Import jobs</Link>
    <section className="staff-panel staff-stack">
      <h1>{importName[job.kind]}</h1>
      <p>{importStatusName[job.status]} · {formatDate(job.createdAt, school.timezone)}</p>
      <progress value={finished} max={job.expectedRows} aria-label="Rows processed" />
      <p>{job.savedRows} saved · {job.rejectedRows} rejected · {remaining} {ended ? "stopped" : "remaining"}</p>
      {job.status === "STAGING" && <Notice>{job.stagedRows} of {job.expectedRows} rows uploaded. Return to the open spreadsheet to finish uploading remaining rows.</Notice>}
      {job.status === "FAILED" && <Notice kind="error">{job.errorCode === "IMPORT_ROW_RETRY_REQUIRED" ?
        "A temporary error stopped this import. Retry the remaining rows." : "The school, term, or result assignment is unavailable. Check access before retrying."}
      {job.expiresAt && <small>Retry by {formatDate(job.expiresAt, school.timezone)}.</small>}</Notice>}
      <ImportJobControls job={job} />
    </section>
    {job.errorTotal > 0 && <section className="staff-panel staff-stack">
      <h2>Rows to fix</h2>
      <ul className="staff-list">{job.errors.map(({ number, errorMessage }) =>
        <li key={number}>Row {number} · {errorMessage ?? "Check the spreadsheet row."}</li>)}</ul>
      <PageControls page={page} pageSize={25} total={job.errorTotal} pageHref={(number) => importPage + "/" + job.id + "?page=" + number} />
    </section>}
  </div>;
}
