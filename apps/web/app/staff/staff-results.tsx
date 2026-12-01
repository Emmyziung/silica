"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { entryPath, formatDate, list, read, write } from "./staff-api";
import type { Offering, ResultWindows } from "./staff-api";
import { ErrorNotice, Notice, PageControls, useResource } from "./staff-ui";
import { useStaff } from "./staff-workspace";
import { ClassContacts } from "./classes/class-contacts";

function TeacherContacts({ termId }: { termId: string }) {
  const load = useCallback(() => read<{ id: string; name: string; missingParentEmails: number }[]>(`${entryPath(termId)}/contact-classes`), [termId]);
  const { data, error, reload } = useResource(load);
  const [classId, setClassId] = useState("");
  if (error) return <ErrorNotice error={error} />;
  if (!data?.length) return null;
  const active = classId || data[0]!.id;
  const missing = data.reduce((total, classroom) => total + classroom.missingParentEmails, 0);
  return <details className="staff-panel">
    <summary>Parent emails for your classes{missing > 0 ? ` · ${missing} missing` : ""}</summary>
    {data.length > 1 && <label className="staff-form-top">Class<select value={active} onChange={(event) => setClassId(event.target.value)}>
      {data.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>}
    <ClassContacts key={active} termId={termId} classId={active} onSaved={reload} />
  </details>;
}

function CutoffSettings({ path, timezone }: { path: string; timezone: string }) {
  const load = useCallback(() => read<ResultWindows>(path), [path]);
  const windows = useResource(load);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const cutoff = windows.data?.teacherEntryClosesAt;
  const closed = Boolean(cutoff && Date.parse(cutoff) <= Date.now());

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = new Date(String(new FormData(event.currentTarget).get("cutoff")));
    setError(undefined);
    setSaved(false);
    if (!Number.isFinite(chosen.getTime()) || chosen.getTime() <= Date.now()) {
      setError(new Error("Choose a time in the future."));
      return;
    }
    setBusy(true);
    try {
      await write(path, "PUT", { teacherEntryClosesAt: chosen.toISOString() });
      setSaved(true);
      windows.reload();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <section className="staff-panel staff-stack" aria-labelledby="cutoff-title">
    <div><p className="staff-kicker">Term settings</p><h2 id="cutoff-title">Score-entry cutoff</h2></div>
    <ErrorNotice error={error ?? windows.error} />
    {!windows.data && !windows.error && <p>Loading the cutoff…</p>}
    {windows.data && <>
      <p>{cutoff ? `Current cutoff: ${formatDate(cutoff, timezone)} (${timezone}).` : "Set a cutoff before teachers can enter marks. Publication opens after this time."}</p>
      {closed ? <Notice>The entry window is closed.</Notice> : <form method="post" onSubmit={(event) => void update(event)} className="staff-inline-form">
        <label>Cutoff date and time (your device time)<input name="cutoff" type="datetime-local" required /></label>
        <button type="submit" className="staff-button" disabled={busy}>{busy ? "Saving…" : "Save cutoff"}</button>
      </form>}
      {saved && <Notice kind="success">Cutoff saved.</Notice>}
    </>}
  </section>;
}

export function StaffResults() {
  const { term } = useStaff();
  return term ? <TermResults termId={term.id} termName={term.name} /> : <Notice>Activate a term to open results.</Notice>;
}

function TermResults({ termId, termName }: { termId: string; termName: string }) {
  const { identity, school } = useStaff();
  const [page, setPage] = useState(1);
  const path = `${entryPath(termId)}/offerings`;
  const load = useCallback(() => list<Offering>(path, page), [path, page]);
  const offerings = useResource(load);
  const admin = identity.role === "SCHOOL_ADMIN";

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading">
      <div><h1>Results</h1><p>{termName}</p></div>
    </header>
    {admin && <CutoffSettings path={`${entryPath(termId)}/lifecycle`} timezone={school.timezone} />}
    {!admin && <TeacherContacts termId={termId} />}
    <section aria-labelledby="offerings-title" className="staff-panel staff-stack">
      <h2 id="offerings-title">{admin ? "Class subjects" : "Your assignments"}</h2>
      <ErrorNotice error={offerings.error} />
      {!offerings.data && !offerings.error && <Notice>Loading class subjects…</Notice>}
      {offerings.data && (offerings.data.data.length ? <ul className="staff-list">
        {offerings.data.data.map((offering) => <li key={offering.id} className="staff-list-row">
          <div><strong>{offering.subject.name}</strong><p>{offering.classroom.name}</p></div>
          <div className="staff-actions">
            {!admin && offering.assignments.subjectTeacher && <span className="staff-tag">Subject teacher</span>}
            {!admin && offering.assignments.classTeacher && <span className="staff-tag">Class teacher</span>}
            <Link className="staff-button staff-button-secondary" href={`/staff/results/${offering.id}`} aria-label={`Open ${offering.classroom.name} ${offering.subject.name}`}>Open roster</Link>
          </div>
        </li>)}
      </ul> : <Notice>There are no class subjects available to you this term.</Notice>)}
      {offerings.data && <PageControls {...offerings.data.meta} onChange={setPage} />}
    </section>
  </div>;
}
