import Link from "next/link";
import { list } from "../../../server/express";
import { pageData, pageNumber, staffContext } from "../../../server/session";
import { importApi, importName, importPage, importStatusName, type ImportJob } from "../../imports/import-types";
import { formatDate } from "../../staff-api";
import { Notice, PageControls } from "../../staff-ui";

export default async function ImportJobsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = pageNumber((await searchParams).page);
  const { school } = await pageData("staff", staffContext);
  const jobs = await pageData("staff", () => list<ImportJob>(importApi, page));
  return <div className="staff-stack staff-page">
    <h1>Import jobs</h1>
    {jobs.data.length ? <ul className="staff-list">{jobs.data.map((job) => <li key={job.id} className="staff-list-row">
      <div><strong>{importName[job.kind]}</strong><p>{formatDate(job.createdAt, school.timezone)} · {job.savedRows} saved · {job.rejectedRows} rejected</p></div>
      <div className="staff-actions"><span className="staff-tag">{importStatusName[job.status]}</span>
        <Link prefetch={false} href={importPage + "/" + job.id}>Open import</Link></div>
    </li>)}</ul> : <Notice>Start an import from Students or a subject roster.</Notice>}
    <PageControls {...jobs.meta} pageHref={(number) => importPage + "?page=" + number} />
  </div>;
}
