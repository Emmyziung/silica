"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { saveResult, transitionResult } from "../server/staff-actions";
import { actionData } from "../server/portal-errors";
import { formatDate } from "./staff-api";
import type { Offering, Publication, Result, ResultWindows, ResultWorkspace, Rules, Score } from "./staff-api";
import { ErrorNotice, Notice } from "./staff-ui";

type Loaded = { offering: Offering; row: ResultWorkspace; rules: Rules; windows: ResultWindows; publication: Publication | null };
type Action = "submit" | "publish";
const actions: Record<Action, { label: string; success: string }> = {
  submit: { label: "Submit marks", success: "Marks submitted." },
  publish: { label: "Publish result", success: "Official result published." },
};

export function ResultEditor({ data, termId, enrollmentId, timeZone, initialTime, admin, termActive }: {
  data: Loaded; termId: string; enrollmentId: string; timeZone: string; initialTime: number; admin: boolean; termActive: boolean;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string>();
  const { row: { result: loadedResult, creditCovered, correction, actions: allowed }, offering, rules, windows, publication } = data;
  const [savedResult, setSavedResult] = useState<Result>();
  const result = savedResult && savedResult.revision > (loadedResult?.revision ?? 0) ? savedResult : loadedResult;
  const [now, setNow] = useState(initialTime);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const dirty = Object.keys(edits).length > 0;
  const [conflictingRevision, setConflictingRevision] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const cutoff = windows.teacherEntryClosesAt;
  const closed = Boolean(cutoff && now >= Date.parse(cutoff));
  const { subjectTeacher } = offering.assignments;
  const correctionOpen = Boolean(correction && !correction.expired && (!correction.expiresAt || now < Date.parse(correction.expiresAt)));
  const regularEdit = Boolean(cutoff && !closed && !publication);
  const canEdit = allowed.canEdit && (!result || result.status === "DRAFT") && (regularEdit || correctionOpen);
  const action = result && (
    result.status === "DRAFT" && (allowed.canSubmit || allowed.canEdit) ? "submit" :
      result.status === "APPROVED" && allowed.canPublish ? "publish" : null
  );
  const actionBlocked = (
    (action === "submit" && ((!regularEdit && !correctionOpen) || dirty || result?.calculationStatus !== "COMPLETE")) ||
    (action === "publish" && (Boolean(allowed.publicationBlocker) || Boolean(correction?.expiresAt && !correctionOpen)))
  );
  const scoreMap = new Map(result?.scores.map(({ componentKey, score }) => [componentKey, score]));
  const officialScores = new Map(publication?.scores.map(({ componentKey, score }) => [componentKey, score]));
  const conflict = conflictingRevision !== undefined;
  const loadedLatest = conflict && conflictingRevision !== (result?.revision ?? 0);
  const correctionDeadline = correction?.expiresAt;
  const crossedCutoff = Boolean(cutoff && initialTime < Date.parse(cutoff) && closed);
  const crossedCorrectionDeadline = Boolean(correctionDeadline && initialTime < Date.parse(correctionDeadline) && !correctionOpen);

  useEffect(() => {
    if ((!cutoff || closed) && (!correctionDeadline || !correctionOpen)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cutoff, closed, correctionDeadline, correctionOpen]);

  useEffect(() => {
    if (crossedCutoff || crossedCorrectionDeadline) router.refresh();
  }, [crossedCutoff, crossedCorrectionDeadline, router]);

  async function commit(action: Action | "save", scores?: Score[]) {
    const revision = result?.revision ?? 0;
    setBusy(true); setError(undefined); setNotice(undefined);
    try {
      if (action === "save") {
        setSavedResult(actionData(await saveResult(termId, offering.id, enrollmentId, revision, scores ?? [])));
        setEdits({});
        setNotice("Marks saved.");
      } else {
        setSavedResult(actionData(await transitionResult(termId, offering.id, enrollmentId, action, revision)));
        setConfirmPublish(false);
        setNotice(actions[action].success);
      }
    } catch (failure) {
      setError(failure);
      if (typeof failure === "object" && failure !== null && "code" in failure && failure.code === "RESULT_REVISION_CONFLICT") {
        setConflictingRevision(revision);
        setConfirmPublish(false);
      }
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
    {notice && <Notice kind="success">{notice}</Notice>}
    {correction && <Notice>{correctionOpen ? "Correction requested" : "Correction window closed"}. {correction.reason}
      {correctionDeadline && <span>Deadline {formatDate(correctionDeadline, timeZone)} ({timeZone}).</span>}
      {correctionOpen && !correctionDeadline && <span>Available while the term and enrollment are active.</span>}
    </Notice>}
    {conflict && <div className="staff-panel staff-stack">
      {!loadedLatest ? <div className="staff-actions">
        <button className="staff-button staff-button-secondary" onClick={() => router.refresh()}>Load latest saved result</button>
      </div> : <>
        {dirty ? <dl className="staff-score-list">
          {rules.assessment.components.filter(({ key }) => Object.hasOwn(edits, key)).map(({ key, name }) => <div key={key}>
            <dt>{name}</dt><dd>You entered {edits[key] || "blank"} · Latest saved {scoreMap.get(key) ?? "blank"}</dd>
          </div>)}
        </dl> : <p>The latest saved result is ready to review.</p>}
        <div className="staff-actions">
          {dirty && <button className="staff-button" onClick={() => { setConflictingRevision(undefined); setError(undefined); }}>Keep my edits</button>}
          <button className="staff-button staff-button-secondary" onClick={() => {
            setEdits({}); setConflictingRevision(undefined); setError(undefined);
          }}>{dirty ? "Use saved marks" : "Continue with latest result"}</button>
        </div>
      </>}
    </div>}
    {(!publication || (result && result.status !== "PUBLISHED")) && <section className="staff-panel staff-stack" aria-labelledby="marks-title">
      <div><p className="staff-kicker">{rules.assessment.name}</p><h2 id="marks-title">{publication ? "Working correction" : "Assessment marks"}</h2></div>
      {!creditCovered && <Notice>This student needs a term credit before marks can be entered. {admin && termActive ?
        <Link href="/staff/credits">Manage credits</Link> : termActive ? "Ask your school administrator to allocate it." : "This term is closed."}</Notice>}
      {!cutoff && termActive && <Notice>The school administrator must set a score-entry cutoff. {admin &&
        <Link href={`/staff/results?term=${termId}&view=subjects`}>Open entry settings</Link>}</Notice>}
      {subjectTeacher && allowed.entryBlocker && <Notice>{allowed.entryBlocker}</Notice>}
      {cutoff && <p>Entry {closed ? "closed" : "closes"} {formatDate(cutoff, timeZone)} ({timeZone}).</p>}
      {canEdit ? <form method="post" onSubmit={save} className="staff-stack">
        <fieldset className="staff-form-grid" disabled={busy || conflict}>
          {rules.assessment.components.map(({ key, name, maximum }) => <label key={key}>{name} <span>out of {maximum}</span>
            <input name={key} type="number" inputMode="decimal" min={0} max={maximum} step="0.01"
              value={edits[key] ?? scoreMap.get(key) ?? ""} onChange={(event) => {
                const value = event.target.value;
                setEdits((current) => ({ ...current, [key]: value }));
              }} />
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
      {action === "publish" && actionBlocked && <Notice>{allowed.publicationBlocker ?? "The correction window is closed."}
        {allowed.needsNextTerm && <Link href="/staff/setup#academic-calendar">Open the academic calendar</Link>}</Notice>}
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
