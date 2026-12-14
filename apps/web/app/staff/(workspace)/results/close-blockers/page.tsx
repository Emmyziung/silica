import Link from "next/link";
import { notFound } from "next/navigation";
import { list } from "../../../../server/express";
import { pageData, pageNumber } from "../../../../server/session";
import { resultHref } from "../../../result-navigation";
import { resultTermContext } from "../../../result-term";
import { termPath, studentName, type Student } from "../../../staff-api";
import { Notice, PageControls } from "../../../staff-ui";

type Blocker = {
  enrollmentId: string; student: Student; classroom: { id: string; name: string }; reportVisible: boolean;
  subjects: { offeringId: string; name: string; nextAction: "RETURNED" | "WAIT_FOR_CLASS" | "REVIEW" | "PUBLISH" }[];
};

const nextActions = {
  RETURNED: "Assigned teacher must correct and resubmit",
  WAIT_FOR_CLASS: "Waiting for subject submission or class review",
  REVIEW: "School administrator must review the report",
  PUBLISH: "School administrator must publish the approved subject",
};

export default async function CloseBlockersPage({ searchParams }: { searchParams: Promise<{ term?: string; page?: string }> }) {
  const search = await searchParams;
  const { identity, term } = await resultTermContext(search.term);
  if (identity.role !== "SCHOOL_ADMIN") notFound();
  if (!term) return <Notice>There is no term to review.</Notice>;
  const page = pageNumber(search.page);
  const blockers = await pageData("staff", () => list<Blocker>(termPath(term.id) + "/close-blockers", page));
  return <div className="staff-page staff-stack">
    <Link prefetch={false} className="staff-back" href={resultHref("/staff/results", term.id)}>Results</Link>
    <header className="staff-page-heading"><div><h1>Term closure blockers</h1><p>{term.name}</p></div></header>
    <section className="staff-panel staff-stack" aria-label="Unresolved student reports">
      <p role="status">{blockers.meta.total} {blockers.meta.total === 1 ? "student report blocks" : "student reports block"} closure.</p>
      {blockers.data.length ? <ul className="staff-list">
        {blockers.data.map((blocker) => <li className="staff-list-row" key={blocker.enrollmentId}>
          <div className="staff-stack">
            <div><strong>{studentName(blocker.student)}</strong><p>{blocker.classroom.name} · {blocker.student.admissionNumber}</p></div>
            <ul className="staff-stack">{blocker.subjects.map((subject) => <li key={subject.offeringId}>
              <Link prefetch={false} href={resultHref(`/staff/results/${subject.offeringId}/${blocker.enrollmentId}`, term.id)}>{subject.name}</Link>
              <p>{nextActions[subject.nextAction]}</p>
            </li>)}</ul>
          </div>
          {blocker.reportVisible && <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(
            `/staff/classes/${blocker.classroom.id}/students/${blocker.enrollmentId}`, term.id)}>Open report</Link>}
        </li>)}
      </ul> : <Notice>{blockers.meta.total ? "This page has no unresolved reports." : "No reports are blocking term closure."}</Notice>}
      <PageControls {...blockers.meta} pageHref={(number) => resultHref("/staff/results/close-blockers", term.id, { page: String(number) })} />
      <div className="staff-actions"><Link prefetch={false} className="staff-button staff-button-secondary" href="/staff/setup#academic-calendar">Return to academic calendar</Link></div>
    </section>
  </div>;
}
