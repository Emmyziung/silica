"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { entryPath, formatDate, list, read, StaffApiError, studentName, write } from "./staff-api";
import type { Offering, Publication, Result, ResultWindows, RosterRow, Rules, Score } from "./staff-api";
import { ErrorNotice, Notice, ResultStatus, useResource } from "./staff-ui";
import { useStaff } from "./staff-workspace";

type Loaded = { offering: Offering; row: RosterRow; rules: Rules; windows: ResultWindows; publication: Publication | null };
type Action = "submit" | "sign-off" | "approve" | "publish";
const actions: Record<Action, { label: string; success: string }> = {
  submit: { label: "Submit for review", success: "Result submitted for review." },
  "sign-off": { label: "Sign off result", success: "Class teacher sign-off recorded." },
  approve: { label: "Approve result", success: "Result approved." },
  publish: { label: "Publish result", success: "Official result published." },
};

export function ResultDetail({ offeringId, enrollmentId }: { offeringId: string; enrollmentId: string }) {
  const { term, school, identity } = useStaff();
  const termEntry = entryPath(term!.id);
  const offeringPath = `${termEntry}/offerings/${encodeURIComponent(offeringId)}`;
  const resultPath = `${offeringPath}/results/${encodeURIComponent(enrollmentId)}`;
  const load = useCallback(async () => {
    const [offering, row, rules, windows] = await Promise.all([
      read<Offering>(offeringPath), read<RosterRow>(`${offeringPath}/roster/${encodeURIComponent(enrollmentId)}`),
      read<Rules>(`${offeringPath}/rules`), read<ResultWindows>(`${termEntry}/lifecycle`),
    ]);
    const publication = row.result?.officialPublication ? (await list<Publication>(`${resultPath}/publications`, 1, 1)).data[0] ?? null : null;
    return { offering, row, rules, windows, publication };
  }, [offeringPath, enrollmentId, termEntry, resultPath]);
  const { data, error, reload } = useResource(load);
  const [notice, setNotice] = useState<string>();

  return <div className="staff-stack staff-page">
    <Link className="staff-back" href={`/staff/results/${encodeURIComponent(offeringId)}`}>Class roster</Link>
    <ErrorNotice error={error} />
    {notice && <Notice kind="success">{notice}</Notice>}
    {!data && !error && <Notice>Loading student result…</Notice>}
    {data && <>
      <header className="staff-page-heading">
        <div><p className="staff-kicker">{data.offering.classroom.name} · {data.offering.subject.name}</p>
          <h1>{studentName(data.row.student)}</h1><p>{data.row.student.admissionNumber} · {term!.name}</p>
        </div>
        <ResultStatus result={data.row.result} />
      </header>
      <ResultEditor key={`${enrollmentId}:${data.row.result?.revision ?? 0}`} data={data} path={resultPath}
        isAdmin={identity.role === "SCHOOL_ADMIN"} timeZone={school.timezone} onChange={(message) => { setNotice(message); reload(); }} />
    </>}
  </div>;
}

function ResultEditor({ data, path, isAdmin, timeZone, onChange }: {
  data: Loaded; path: string; isAdmin: boolean; timeZone: string; onChange: (message?: string) => void;
}) {
  const { row: { result, creditCovered }, offering, rules, windows, publication } = data;
  const [now, setNow] = useState(() => Date.now());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const cutoff = windows.teacherEntryClosesAt;
  const closed = Boolean(cutoff && now >= Date.parse(cutoff));
  const { subjectTeacher, classTeacher } = offering.assignments;
  const canEdit = subjectTeacher && creditCovered && Boolean(cutoff) && !closed && (!result || result.status === "DRAFT");
  const action = result && (
    result.status === "DRAFT" && subjectTeacher ? "submit" :
    result.status === "SUBMITTED" && result.classReviewRequired && !result.classSignedOffAt && classTeacher ? "sign-off" :
    result.status === "SUBMITTED" && isAdmin ? "approve" :
    result.status === "APPROVED" && isAdmin ? "publish" : null
  );
  const actionBlocked = !cutoff || (
    (action === "submit" && (closed || dirty || result?.calculationStatus !== "COMPLETE")) ||
    (action === "approve" && result?.classReviewRequired && !result.classSignedOffAt) ||
    (action === "publish" && !closed)
  );
  const scoreMap = new Map(result?.scores.map(({ componentKey, score }) => [componentKey, score]));
  const officialScores = new Map(publication?.scores.map(({ componentKey, score }) => [componentKey, score]));
  const conflict = error instanceof StaffApiError && error.code === "RESULT_REVISION_CONFLICT";

  useEffect(() => {
    if (!cutoff || closed) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cutoff, closed]);

  async function commit(action: Action | "save", scores?: Score[]) {
    setBusy(true); setError(undefined);
    try {
      const revision = result?.revision ?? 0;
      if (action === "save") {
        await write<Result>(path, "PUT", { revision, scores });
        setDirty(false);
        onChange("Marks saved.");
      } else {
        await write<Result>(`${path}/${action}`, "POST", { revision });
        setConfirmPublish(false);
        onChange(actions[action].success);
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const scores: Score[] = [];
    for (const { key } of rules.assessment.components) {
      const value = String(fields.get(key) ?? "").trim();
      if (value !== "") scores.push({ componentKey: key, score: Number(value) });
    }
    void commit("save", scores);
  }

  return <>
    <ErrorNotice error={error} />
    {conflict && <div className="staff-actions"><button className="staff-button staff-button-secondary" onClick={() => { setError(undefined); onChange(); }}>Reload result</button></div>}
    {(!publication || result?.status !== "PUBLISHED") && <section className="staff-panel staff-stack" aria-labelledby="marks-title">
      <div><p className="staff-kicker">{rules.assessment.name}</p><h2 id="marks-title">Assessment marks</h2></div>
      {!creditCovered && <Notice>This student needs a term credit before marks can be entered.</Notice>}
      {!cutoff && <Notice>The school administrator must set a score-entry cutoff.</Notice>}
      {cutoff && <p>Entry {closed ? "closed" : "closes"} {formatDate(cutoff, timeZone)} ({timeZone}).</p>}
      {canEdit ? <form method="post" onSubmit={save} className="staff-stack" onChange={() => setDirty(true)}>
        <fieldset className="staff-form-grid" disabled={busy || conflict}>
          {rules.assessment.components.map(({ key, name, maximum }) => <label key={key}>{name} <span>out of {maximum}</span>
            <input name={key} type="number" inputMode="decimal" min={0} max={maximum} step="0.01" defaultValue={scoreMap.get(key)} />
          </label>)}
        </fieldset>
        <div className="staff-actions"><button className="staff-button" disabled={busy || conflict || !dirty} type="submit">Save marks</button></div>
      </form> : <dl className="staff-score-list">
        {rules.assessment.components.map(({ key, name, maximum }) => <div key={key}><dt>{name}</dt><dd>{scoreMap.get(key) ?? "—"} / {maximum}</dd></div>)}
      </dl>}
      <dl className="staff-score-total"><div><dt>Saved total</dt><dd>{result?.total ?? "—"}</dd></div><div><dt>Grade</dt><dd>{result?.grade ?? "—"}</dd></div></dl>
    </section>}
    {action && <section className="staff-panel staff-stack" aria-labelledby="review-title">
      <h2 id="review-title">Review &amp; publication</h2>
      {action === "submit" && dirty && <Notice>Save your changes before submitting.</Notice>}
      {action === "submit" && result?.calculationStatus !== "COMPLETE" && <Notice>All required marks must be saved before submission.</Notice>}
      {action === "approve" && actionBlocked && <Notice>Approval requires the assigned class teacher’s sign-off.</Notice>}
      {action === "publish" && actionBlocked && <Notice>Publication opens after the score-entry cutoff.</Notice>}
      {confirmPublish ? <div className="staff-confirm">
        <p>Publish this result as the official version?</p>
        <div className="staff-actions">
          <button className="staff-button" disabled={busy || conflict || actionBlocked} onClick={() => void commit("publish")}>Confirm publication</button>
          <button className="staff-button staff-button-secondary" disabled={busy} onClick={() => setConfirmPublish(false)}>Cancel</button>
        </div>
      </div> : <div className="staff-actions"><button className="staff-button" disabled={busy || conflict || actionBlocked}
        onClick={() => { if (action === "publish") setConfirmPublish(true); else void commit(action); }}>{actions[action].label}</button></div>}
    </section>}
    {publication && <section className="staff-panel staff-stack staff-official" aria-labelledby="official-title">
      <div><p className="staff-kicker">Published · Version {publication.version}</p><h2 id="official-title">Official result</h2></div>
      <p>Published {formatDate(publication.publishedAt, timeZone)} ({timeZone}).</p>
      <dl className="staff-score-list">
        {rules.assessment.components.map(({ key, name, maximum }) => <div key={key}><dt>{name}</dt><dd>{officialScores.get(key) ?? "—"} / {maximum}</dd></div>)}
      </dl>
      <dl className="staff-score-total"><div><dt>Official total</dt><dd>{publication.total}</dd></div><div><dt>Official grade</dt><dd>{publication.grade}</dd></div></dl>
    </section>}
  </>;
}
