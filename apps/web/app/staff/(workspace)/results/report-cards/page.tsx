import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../../../../server/express";
import { issueReportCards, saveReportCardComments } from "../../../../server/report-card-actions";
import { pageData } from "../../../../server/session";
import {
  cardApi, cardPage, cardStudentPath, classCardPath, reportCardsHref,
  type CardBatch, type CardClass, type CardWorkspace, type IssuedCard,
} from "../../../../report-cards/card-api";
import { CardEditForm } from "../../../../report-cards/card-edit-form";
import { ReportCardSettings } from "../../../../report-cards/card-settings";
import { PrintButton } from "../../../../report-cards/print-button";
import { ClassPrintButton } from "../../../../report-cards/class-print-button";
import { ReportCardDocument } from "../../../../report-cards/report-card-document";
import { readStaffCardLogo } from "../../../../report-cards/report-card-logo";
import printStyles from "../../../../report-cards/report-card.module.css";
import { ActionButton } from "../../../action-button";
import { resultHref } from "../../../result-navigation";
import { resultTermContext } from "../../../result-term";
import { studentName, type Classroom } from "../../../staff-api";
import { Notice } from "../../../staff-ui";

type Search = { term?: string; classId?: string; enrollment?: string; version?: string; batch?: string };

export default async function ReportCardsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  if (search.batch) return <ClassPrint batchId={search.batch} />;
  const { identity, term, terms } = await resultTermContext(search.term, true);
  const admin = identity.role === "SCHOOL_ADMIN";
  if (!term) return <div className="staff-page staff-stack"><h1>Report cards</h1>
    <Notice>Activate a term to prepare report cards.</Notice>{admin && <ReportCardSettings />}</div>;
  if (search.enrollment && search.classId) {
    const scope = { term: term.id, classId: search.classId, enrollment: search.enrollment };
    return search.version ? <StudentPrint {...scope} version={search.version} /> : <StudentWorkspace {...scope} />;
  }

  const classes = await pageData("staff", () => read<Classroom[]>(classCardPath(term.id)));
  const currentClass = search.classId ? classes.find(({ id }) => id === search.classId) : classes[0];
  if (search.classId && !currentClass) notFound();
  const data = currentClass && await pageData("staff", () => read<CardClass>(classCardPath(term.id, currentClass.id)));
  const issued = data?.rows.filter(({ current }) => current).length ?? 0;
  const ready = data?.rows.filter(({ ready }) => ready).length ?? 0;
  const changed = data?.rows.filter(({ changed: pending }) => pending).length ?? 0;
  const blocked = (data?.rows.length ?? 0) - ready;
  return <div className="staff-page staff-stack">
    <Link prefetch={false} className="staff-back" href={resultHref("/staff/results", term.id)}>Results</Link>
    <header className="staff-page-heading"><div><h1>Report cards</h1><p>{term.name}</p></div></header>
    <div className="staff-actions">
      <form action={cardPage} className="staff-inline-form" method="get">
        <label>Term<select name="term" defaultValue={term.id}>
          {terms.map(({ id, name, startsOn }) => <option key={id} value={id}>{name} · {startsOn}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary">View term</button>
      </form>
      {currentClass && <form action={cardPage} className="staff-inline-form" method="get">
        <input type="hidden" name="term" value={term.id} />
        <label>Class<select name="classId" defaultValue={currentClass.id}>
          {classes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary">View class</button>
      </form>}
    </div>
    {admin && <ReportCardSettings />}
    {currentClass && data ? <section className="staff-panel staff-stack">
      <h2>{data.className}</h2>
      <p>{issued} issued{admin && <> · {ready} with complete published marks · {blocked} waiting{changed > 0 && <> · {changed} ready to issue or update</>}</>}</p>
      {data.ranked && <Notice>{data.cohortReady ? "Class positions are issued together for this cohort." : "The ranked cohort is waiting for published marks."}</Notice>}
      <div className="staff-actions">
        {data.batchPreview && changed > 0 && <ActionButton reviewVersion={data.batchPreview} conflictCode="REPORT_CARD_PREVIEW_CHANGED"
          invoke={issueReportCards.bind(null, term.id, currentClass.id, null, data.batchPreview)}
          disabled={!data.cohortReady} label="Issue ready cards" pendingLabel="Issuing…" success="Report cards issued." className="staff-button" />}
        {issued > 0 && <ClassPrintButton term={term.id} classId={currentClass.id} />}
      </div>
      {admin && <details>
        <summary>Export class data</summary>
        <div className="staff-actions">
          {(["results", "roster"] as const).flatMap((kind) => (["csv", "xlsx"] as const).map((format) =>
            <a className="staff-button staff-button-secondary" key={kind + format} href={cardPage + "/export?" + new URLSearchParams({
              term: term.id, classId: currentClass.id, kind, format,
            })}>{kind === "results" ? "Published results" : "Class roster"} ({format.toUpperCase()})</a>,
          ))}
        </div>
      </details>}
      {data.rows.length ? <ul className="staff-list">
        {data.rows.map((row) => <li className="staff-list-row" key={row.enrollmentId}>
          <div>
            <strong>{studentName(row.student)}</strong>
            <p>{row.student.admissionNumber}{row.endedAt && " · Previous enrollment"}</p>
            {row.current && <p>Issued version {row.current.version}{row.changed && " · Changes to review"}</p>}
            {!row.current && !row.ready && <p>{row.missingSubjects.length ? "Waiting for " + row.missingSubjects.join(", ") : "No applicable subjects"}</p>}
          </div>
          <Link prefetch={false} className="staff-button staff-button-secondary" href={reportCardsHref(term.id, currentClass.id, { enrollment: row.enrollmentId })}>
            {admin ? "Review card" : "Open card"}
          </Link>
        </li>)}
      </ul> : <Notice>No issued report cards for this class.</Notice>}
    </section> : <Notice>No classes with enrollments are available for this term.</Notice>}
  </div>;
}

async function StudentWorkspace({ term, classId, enrollment }: { term: string; classId: string; enrollment: string }) {
  const { candidate, versions } = await pageData("staff", () => read<CardWorkspace>(cardStudentPath(term, classId, enrollment)));
  const logo = await readStaffCardLogo(candidate?.snapshot?.school.logoId ?? null);
  return <div className="staff-page staff-stack">
    <Link prefetch={false} className="staff-back" href={reportCardsHref(term, classId)}>Class report cards</Link>
    <h1>{candidate ? studentName(candidate.student) : "Issued report cards"}</h1>
    {versions.length > 0 && <section className="staff-panel staff-stack" aria-label="Issued versions">
      <h2>Issued versions</h2>
      <ul className="staff-list">{versions.map(({ version, issuedAt }, index) => <li className="staff-list-row" key={version}>
        <span>Version {version}{index === 0 && " · Current"}</span>
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-label={"Open version " + version}
          href={reportCardsHref(term, classId, { enrollment, version: String(version) })}>View issued report</Link>
        <time dateTime={issuedAt}>{issuedAt.slice(0, 10)}</time>
      </li>)}</ul>
    </section>}
    {!candidate && versions.length === 0 && <Notice>The school has yet to issue a report card for this student.</Notice>}
    {candidate && <>
      <details className="staff-panel staff-stack">
        <summary>Comments for the next version</summary>
        <CardEditForm invoke={saveReportCardComments.bind(null, term, classId, enrollment)} label="Save comments">
          <label>Class teacher comment<textarea name="teacher" rows={3} maxLength={500} defaultValue={candidate.comments.teacher} /></label>
          <label>School head comment<textarea name="principal" rows={3} maxLength={500} defaultValue={candidate.comments.principal} /></label>
        </CardEditForm>
      </details>
      {candidate.snapshot && candidate.preview ? <>
        <section className="staff-panel staff-actions">
          {candidate.ranked ? <Notice>Issue this student’s ranked card from the class report cards page.</Notice> :
            <ActionButton invoke={issueReportCards.bind(null, term, classId, enrollment, candidate.preview)} reviewVersion={candidate.preview} conflictCode="REPORT_CARD_PREVIEW_CHANGED"
              label={candidate.current ? "Issue new version" : "Issue report card"} disabled={!candidate.changed} pendingLabel="Issuing…"
              success="Report card issued." className="staff-button" />}
        </section>
        <ReportCardDocument snapshot={candidate.snapshot} logo={logo} />
      </> : <Notice>{candidate.missingSubjects.length ? "Waiting for published marks in " + candidate.missingSubjects.join(", ") + "." : "There are no applicable subjects for this student."}</Notice>}
    </>}
  </div>;
}

async function StudentPrint({ term, classId, enrollment, version }: { term: string; classId: string; enrollment: string; version: string }) {
  if (!/^\d{1,10}$/u.test(version)) notFound();
  const card = await pageData("staff", () => read<IssuedCard>(cardStudentPath(term, classId, enrollment) + "/versions/" + version));
  const logo = await readStaffCardLogo(card.snapshot.school.logoId);
  return <div className="staff-page staff-stack" data-report-print>
    <div className={printStyles.toolbar}>
      <Link prefetch={false} className="staff-back" href={reportCardsHref(term, classId, { enrollment })}>Student report card</Link>
      <div className="staff-actions">
        <a className="staff-button staff-button-secondary" href={cardPage + "/pdf?" + new URLSearchParams({ term, classId, enrollment, version })}>Download PDF</a>
        <PrintButton label="Print report card" />
      </div>
    </div>
    <ReportCardDocument snapshot={card.snapshot} issue={card} logo={logo} />
  </div>;
}

async function ClassPrint({ batchId }: { batchId: string }) {
  const batch = await pageData("staff", () => read<CardBatch>(cardApi + "/batches/" + encodeURIComponent(batchId)));
  const { termId, classId, cards } = batch;
  const logoIds = [...new Set(cards.map(({ snapshot }) => snapshot.school.logoId))];
  const logos = new Map(await Promise.all(logoIds.map(async (id) => [id, await readStaffCardLogo(id)] as const)));
  return <div className="staff-page staff-stack" data-report-print>
    <div className={printStyles.toolbar}>
      <Link prefetch={false} className="staff-back" href={reportCardsHref(termId, classId)}>Class report cards</Link>
      <div className="staff-actions">
        <a className="staff-button staff-button-secondary" href={cardPage + "/pdf?" + new URLSearchParams({ batch: batchId })}>Download class PDF</a>
        <PrintButton label={`Print ${cards.length} report ${cards.length === 1 ? "card" : "cards"}`} />
      </div>
    </div>
    <div className={printStyles.sheet}>{cards.map((card) =>
      <ReportCardDocument key={card.enrollmentId} snapshot={card.snapshot} issue={card} logo={logos.get(card.snapshot.school.logoId)} />,
    )}</div>
  </div>;
}
