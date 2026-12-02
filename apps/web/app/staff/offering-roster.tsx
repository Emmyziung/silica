"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { entryPath, list, read, studentName, write } from "./staff-api";
import type { Offering, RosterRow } from "./staff-api";
import { ErrorNotice, Notice, PageControls, ResultStatus, useResource } from "./staff-ui";
import { useStaff } from "./staff-workspace";

export function OfferingRoster({ offeringId }: { offeringId: string }) {
  const { identity, term } = useStaff();
  const [page, setPage] = useState(1);
  const [excluded, setExcluded] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [failure, setFailure] = useState<unknown>();
  const path = `${entryPath(term!.id)}/offerings/${encodeURIComponent(offeringId)}`;
  const load = useCallback(async () => {
    const rosterPath = `${path}/roster${excluded ? "?participation=excluded" : ""}`;
    const [offering, roster] = await Promise.all([read<Offering>(path), list<RosterRow>(rosterPath, page)]);
    return { offering, roster };
  }, [path, page, excluded]);
  const { data, error, reload } = useResource(load);
  const admin = identity.role === "SCHOOL_ADMIN";
  const canChange = admin || data?.offering.assignments.subjectTeacher;

  async function setParticipation(id: string) {
    setBusy(id); setFailure(undefined);
    try { await write(`${path}/roster/${id}/participation`, "PUT", { included: excluded }); setPage(1); reload(); }
    catch (problem) { setFailure(problem); }
    finally { setBusy(undefined); }
  }

  return <div className="staff-stack staff-page">
    <Link className="staff-back" href={admin ? "/staff/results" : "/staff"}>Results</Link>
    <ErrorNotice error={failure ?? error} />
    {!data && !error && <Notice>Loading class roster…</Notice>}
    {data && <>
      <header className="staff-page-heading"><div><p className="staff-kicker">{data.offering.classroom.name} · {term!.name}</p><h1>{data.offering.subject.name}</h1><p>Select a student to open their result.</p></div></header>
      <section className="staff-panel staff-stack" aria-labelledby="roster-title">
        <h2 id="roster-title">Class roster</h2>
        {data.offering.optional && <div className="staff-actions" aria-label="Optional subject roster filter">
          <button className="staff-button staff-button-secondary" aria-pressed={!excluded} onClick={() => { setExcluded(false); setPage(1); }}>Taking subject</button>
          <button className="staff-button staff-button-secondary" aria-pressed={excluded} onClick={() => { setExcluded(true); setPage(1); }}>Not taking subject</button>
        </div>}
        {data.roster.data.length ? <ul className="staff-list">
          {data.roster.data.map(({ enrollmentId, student, creditCovered, result }) => <li key={enrollmentId} className="staff-list-row">
            <div><strong>{studentName(student)}</strong><p>{student.admissionNumber}</p></div>
            <div className="staff-actions">
              {!excluded && <>
                {!creditCovered && <span className="staff-tag staff-tag-empty">Credit needed</span>}
                <ResultStatus result={result} />
                <Link href={`/staff/results/${data.offering.id}/${enrollmentId}`} className="staff-button staff-button-secondary"
                  aria-label={`Open result for ${studentName(student)}`}>Open result</Link>
              </>}
              {data.offering.optional && canChange && (excluded || !result) && <button className="staff-text-button" type="button"
                disabled={Boolean(busy)} onClick={() => void setParticipation(enrollmentId)}>{busy === enrollmentId ? "Saving…" : excluded ? "Add back" : "Not taking subject"}</button>}
            </div>
          </li>)}
        </ul> : <Notice>{excluded ? "No students have been taken off this subject roster." : "No students are on this subject roster."}</Notice>}
        <PageControls {...data.roster.meta} onChange={setPage} />
      </section>
    </>}
  </div>;
}
