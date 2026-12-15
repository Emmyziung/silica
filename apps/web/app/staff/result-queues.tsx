import Link from "next/link";
import { all, list, read } from "../server/express";
import { pageData, pageNumber } from "../server/session";
import { reportStatusLabel, type ReportStatus } from "./classes/report-api";
import type { SavedResultFilter } from "../server/result-filter-actions";
import { SavedResultFilters } from "./saved-result-filters";
import { resultHref } from "./result-navigation";
import { entryPath, formatDate, studentName, type Offering, type Result, type Student, type Term } from "./staff-api";
import { Notice, PageControls, ResultStatus } from "./staff-ui";

const queueLabels = { reports: "Student reports", results: "Subject results", corrections: "Corrections" };
const subjectStatuses = { DRAFT: "Draft", SUBMITTED: "Submitted", APPROVED: "Approved", PUBLISHED: "Published" };
const correctionStates = { OPEN: "Open", EXPIRED: "Expired", RESOLVED: "Resolved" };
type Queue = keyof typeof queueLabels;
export type QueueSearch = { queue?: string; page?: string; classId?: string; subjectId?: string; status?: string };
type QueueResult = Result & {
  student: Student; offering: Pick<Offering, "classId" | "subjectId" | "classroom" | "subject">; offeringId: string; enrollmentId: string; enrollmentEnded: boolean;
};
type QueueReport = { student: Student; classroom: { id: string; name: string }; enrollmentId: string; status: ReportStatus; canSend: boolean; canApprove: boolean };
type QueueCorrection = Pick<QueueResult, "student" | "offering" | "offeringId" | "enrollmentId" | "enrollmentEnded"> & {
  result: Result | null; officialPublication: Result["officialPublication"];
  correction: { state: keyof typeof correctionStates; reason: string; expiresAt: string | null; openedAt: string };
};

export async function ResultQueues({ search, base, term, admin, timezone }: {
  search: QueueSearch; base: string; term: Term; admin: boolean; timezone: string;
}) {
  const entry = entryPath(term.id);
  const queue = search.queue && Object.hasOwn(queueLabels, search.queue) ? search.queue as Queue : admin ? "reports" : "results";
  const statuses = queue === "reports" ? reportStatusLabel : queue === "results" ? subjectStatuses : correctionStates;
  const statusValue = search.status ?? (admin && queue === "reports" ? "AWAITING_ADMIN" : "");
  const status = Object.hasOwn(statuses, statusValue) ? statusValue : "";
  const page = pageNumber(search.page);
  const [offerings, saved] = await pageData("staff", () => Promise.all([
    all<Offering>(entry + "/offerings"), read<SavedResultFilter[]>("academic/result-filters"),
  ]));
  const classes = new Map(offerings.map(({ classId, classroom }) => [classId, classroom.name]));
  const classId = search.classId && classes.has(search.classId) ? search.classId : "";
  const subjects = new Map(offerings.filter((offering) => !classId || offering.classId === classId)
    .map(({ subjectId, subject }) => [subjectId, subject.name]));
  const subjectId = queue !== "reports" && search.subjectId && subjects.has(search.subjectId) ? search.subjectId : "";
  const statusParam = queue === "reports" ? "reportStatus" : queue === "results" ? "status" : "correctionState";
  const query = new URLSearchParams({ kind: queue, ...(classId ? { classId } : {}),
    ...(subjectId ? { subjectId } : {}), ...(status || queue === "corrections" ? { [statusParam]: status || "ALL" } : {}) });
  const data = await pageData("staff", () => list<QueueResult | QueueReport | QueueCorrection>(entry + "/queue?" + query, page));

  return <section className="staff-panel staff-stack" aria-labelledby="result-queue-heading">
    <h2 id="result-queue-heading">Work queues</h2>
    <nav className="staff-actions" aria-label="Result queues">
      {Object.entries(queueLabels).map(([key, label]) => <Link key={key} prefetch={false} aria-current={queue === key ? "page" : undefined}
        href={resultHref(base, term.id, { queue: key })} className="staff-button staff-button-secondary">{label}</Link>)}
    </nav>
    <form className="staff-inline-form" action={base} method="get">
      <input type="hidden" name="term" value={term.id} /><input type="hidden" name="queue" value={queue} />
      <label>Class<select name="classId" defaultValue={classId}>
        <option value="">All classes</option>
        {[...classes].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select></label>
      {queue !== "reports" && <label>Subject<select name="subjectId" defaultValue={subjectId}>
        <option value="">All subjects</option>
        {[...subjects].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select></label>}
      <label>Status<select name="status" defaultValue={status}>
        <option value="">All statuses</option>
        {Object.entries(statuses).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select></label>
      <button className="staff-button staff-button-secondary">Apply filters</button>
    </form>
    <SavedResultFilters base={base} current={{ queue, termId: term.id, status,
      ...(classId ? { classId } : {}), ...(subjectId ? { subjectId } : {}) }}
      saved={saved.filter(({ filters }) => filters.termId === term.id)} classIds={[...classes.keys()]}
      subjectIds={[...new Set(offerings.map(({ subjectId }) => subjectId))]} />
    <p role="status">{data.meta.total} {data.meta.total === 1 ? "match" : "matches"} across all pages</p>
    {data.data.length ? <ul className="staff-list">
      {data.data.map((row) => "classroom" in row ? <li key={row.enrollmentId} className="staff-list-row">
        <div><strong>{studentName(row.student)}</strong><p>{row.classroom.name} · {row.student.admissionNumber}</p></div>
        <div className="staff-actions"><span className="staff-tag">{reportStatusLabel[row.status]}</span>
          <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(
            `/staff/classes/${row.classroom.id}/students/${row.enrollmentId}`, term.id)}>
            {row.canApprove || row.canSend ? "Review report" : "Open report"}</Link>
        </div>
      </li> : <li key={`${row.offeringId}/${row.enrollmentId}`} className="staff-list-row">
        <div><strong>{studentName(row.student)}</strong><p>{row.offering.classroom.name} · {row.offering.subject.name} · {row.student.admissionNumber}</p>
          {"correction" in row && <><p>{row.correction.reason}</p>
            <p>{row.correction.expiresAt ? `Deadline ${formatDate(row.correction.expiresAt, timezone)} (${timezone})` :
              row.correction.state === "RESOLVED" ? "Case resolved" :
                row.correction.state === "EXPIRED" ? "The entry window has ended" : "Available while the term and enrollment are active"}</p></>}
        </div>
        <div className="staff-actions">
          {"correction" in row ? <span className="staff-tag">{correctionStates[row.correction.state]}</span> : <ResultStatus result={row} />}
          <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(
            `/staff/results/${row.offeringId}/${row.enrollmentId}`, term.id)}>Open result</Link>
        </div>
      </li>)}
    </ul> : <Notice>{page > 1 ? "There are no matches on this page." : "Nothing matches these filters."}</Notice>}
    <PageControls {...data.meta} pageHref={(number) => resultHref(base, term.id, {
      queue, classId, subjectId, status, page: String(number),
    })} />
  </section>;
}
