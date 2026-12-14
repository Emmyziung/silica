import Link from "next/link";
import { list, read } from "../server/express";
import { pageData } from "../server/session";
import { setParticipation } from "../server/staff-actions";
import { ActionButton } from "./action-button";
import { entryPath, studentName } from "./staff-api";
import type { Offering, RosterRow } from "./staff-api";
import { Notice, PageControls, ResultStatus } from "./staff-ui";
import { resultHref } from "./result-navigation";
import { resultTermContext } from "./result-term";

export async function OfferingRoster({ offeringId, page, excluded, selectedTerm }: { offeringId: string; page: number; excluded: boolean; selectedTerm?: string | undefined }) {
  const { identity, term } = await resultTermContext(selectedTerm);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const path = entryPath(term.id) + "/offerings/" + encodeURIComponent(offeringId);
  const rosterPath = path + "/roster" + (excluded ? "?participation=excluded" : "");
  const [offering, roster] = await pageData("staff", () => Promise.all([
    read<Offering>(path), list<RosterRow>(rosterPath, page),
  ]));
  const admin = identity.role === "SCHOOL_ADMIN";
  const canChange = term.status === "ACTIVE" && (admin || offering.assignments.subjectTeacher);
  const href = "/staff/results/" + offering.id;
  return <div className="staff-stack staff-page">
    <Link prefetch={false} className="staff-back" href={resultHref(admin ? "/staff/results" : "/staff", term.id, { view: "subjects" })}>Class subjects</Link>
    <header className="staff-page-heading"><div><p className="staff-kicker">{offering.classroom.name} · {term.name}</p>
      <h1>{offering.subject.name}</h1><p>Select a student to open their result.</p></div></header>
    <section className="staff-panel staff-stack" aria-labelledby="roster-title">
      <h2 id="roster-title">Class roster</h2>
      {offering.optional && <div className="staff-actions" aria-label="Optional subject roster filter">
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={!excluded ? "page" : undefined} href={resultHref(href, term.id)}>Taking subject</Link>
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={excluded ? "page" : undefined} href={resultHref(href, term.id, { participation: "excluded" })}>Not taking subject</Link>
      </div>}
      {roster.data.length ? <ul className="staff-list">
        {roster.data.map(({ enrollmentId, student, creditCovered, result }) => <li key={enrollmentId} className="staff-list-row">
          <div><strong>{studentName(student)}</strong><p>{student.admissionNumber}</p></div>
          <div className="staff-actions">
            {!excluded && <>
              {!creditCovered && <span className="staff-tag staff-tag-empty">Credit needed</span>}
              <ResultStatus result={result} />
              <Link prefetch={false} href={resultHref(href + "/" + enrollmentId, term.id)} className="staff-button staff-button-secondary"
                aria-label={`Open result for ${studentName(student)}`}>Open result</Link>
            </>}
            {offering.optional && canChange && (excluded || !result) &&
              <ActionButton className="staff-text-button" label={excluded ? "Add back" : "Not taking subject"}
                invoke={setParticipation.bind(null, term.id, offering.id, enrollmentId, excluded)} />}
          </div>
        </li>)}
      </ul> : <Notice>{excluded ? "No students have been taken off this subject roster." : "No students are on this subject roster."}</Notice>}
      <PageControls {...roster.meta} pageHref={(number) => resultHref(href, term.id, {
        page: String(number), ...(excluded ? { participation: "excluded" } : {}),
      })} />
    </section>
  </div>;
}
