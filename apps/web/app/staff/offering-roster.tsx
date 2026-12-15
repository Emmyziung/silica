import Link from "next/link";
import { list, read } from "../server/express";
import { pageData } from "../server/session";
import { setParticipation } from "../server/staff-actions";
import { ActionButton } from "./action-button";
import { entryPath, studentName } from "./staff-api";
import type { Offering, RosterRow, Student } from "./staff-api";
import { MarksImport } from "./imports/marks-import";
import { Notice, PageControls, ResultStatus } from "./staff-ui";
import { resultHref } from "./result-navigation";
import { resultTermContext } from "./result-term";

type Candidate = { enrollmentId: string; student: Student; hasDraft: boolean; creditCovered: boolean };

export async function OfferingRoster({ offeringId, page, excluded, lateEntry, selectedTerm }: {
  offeringId: string; page: number; excluded: boolean; lateEntry?: boolean; selectedTerm?: string | undefined;
}) {
  const { identity, term } = await resultTermContext(selectedTerm);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const admin = identity.role === "SCHOOL_ADMIN";
  const lateEntryAvailable = admin && term.status === "ACTIVE";
  const showCandidates = lateEntry && lateEntryAvailable;
  const path = entryPath(term.id) + "/offerings/" + encodeURIComponent(offeringId);
  const rosterPath = path + "/roster" + (excluded ? "?participation=excluded" : "");
  const [offering, roster, candidates] = await pageData("staff", () => Promise.all([
    read<Offering>(path), showCandidates ? null : list<RosterRow>(rosterPath, page),
    showCandidates ? list<Candidate>(path + "/late-entry-candidates", page) : null,
  ]));
  const canChange = term.status === "ACTIVE" && (admin || offering.assignments.subjectTeacher);
  const href = "/staff/results/" + offering.id;
  return <div className="staff-stack staff-page">
    <Link prefetch={false} className="staff-back" href={resultHref(admin ? "/staff/results" : "/staff", term.id, { view: "subjects" })}>Class subjects</Link>
    <header className="staff-page-heading"><div><p className="staff-kicker">{offering.classroom.name} · {term.name}</p>
      <h1>{offering.subject.name}</h1><p>Select a student to open their result.</p></div></header>
    {!admin && offering.assignments.subjectTeacher && !excluded && <MarksImport key={term.id + offering.id} termId={term.id} offeringId={offering.id} />}
    <section className="staff-panel staff-stack" aria-labelledby="roster-title">
      <h2 id="roster-title">{showCandidates ? "Late-entry candidates" : "Class roster"}</h2>
      {(offering.optional || lateEntryAvailable) && <div className="staff-actions" aria-label="Roster view">
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={!excluded && !showCandidates ? "page" : undefined} href={resultHref(href, term.id)}>{offering.optional ? "Taking subject" : "Roster"}</Link>
        {offering.optional && <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={excluded && !showCandidates ? "page" : undefined}
          href={resultHref(href, term.id, { participation: "excluded" })}>Not taking subject</Link>}
        {lateEntryAvailable && <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={showCandidates ? "page" : undefined}
          href={resultHref(href, term.id, { participation: "late-entry" })}>Late-entry candidates</Link>}
      </div>}
      {candidates && <>
        {candidates.data.length ? <ul className="staff-list">{candidates.data.map(({ enrollmentId, student, hasDraft, creditCovered }) =>
          <li className="staff-list-row" key={enrollmentId}>
            <div><strong>{studentName(student)}</strong><p>{student.admissionNumber} · {hasDraft ? "Draft marks" : "No result"}{!creditCovered && " · Credit needed"}</p></div>
            <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(href + "/" + enrollmentId, term.id)}>Open student result</Link>
          </li>)}</ul> : <Notice>{term.teacherEntryClosesAt && Date.now() >= Date.parse(term.teacherEntryClosesAt) ?
          "No students on this roster need a late-entry case." : "Late-entry candidates become available after the normal entry cutoff."}</Notice>}
        <PageControls {...candidates.meta} pageHref={(number) => resultHref(href, term.id, { participation: "late-entry", page: String(number) })} />
      </>}
      {roster && (roster.data.length ? <ul className="staff-list">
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
      </ul> : <Notice>{excluded ? "No students have been taken off this subject roster." : "No students are on this subject roster."}</Notice>)}
      {roster && <PageControls {...roster.meta} pageHref={(number) => resultHref(href, term.id, {
        page: String(number), ...(excluded ? { participation: "excluded" } : {}),
      })} />}
    </section>
  </div>;
}
