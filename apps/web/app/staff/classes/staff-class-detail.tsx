"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { all, read, write } from "../staff-api";
import type { Classroom } from "../staff-api";
import { ErrorNotice, Notice, useResource } from "../staff-ui";
import { useStaff } from "../staff-workspace";
import { ClassResultsSheet } from "./class-results-sheet";
import { ClassTermPanel } from "./class-term-panel";

export function StaffClassDetail({ classId }: { classId: string }) {
  const { identity } = useStaff();
  return identity.role === "SCHOOL_ADMIN" ? <ClassDetail classId={classId} /> : <Notice>Class setup is available to school administrators.</Notice>;
}

function ClassDetail({ classId }: { classId: string }) {
  const { term } = useStaff();
  const load = useCallback(() => read<Classroom>(`academic/classes/${encodeURIComponent(classId)}`), [classId]);
  const { data: classroom, error, reload } = useResource(load);
  const [settingsOpen, setSettingsOpen] = useState(false);
  return <div className="class-detail">
    <details className="class-return">
      <summary>Class directory</summary>
      <Link href="/staff/classes">← Back to all classes</Link>
    </details>
    <ErrorNotice error={error} />
    {!classroom && !error && <Notice>Loading class…</Notice>}
    {classroom && <>
      {term ? <ClassResultsSheet classroom={classroom} term={term} /> : <section className="class-sheet class-sheet-header">
        <div><h1>{classroom.name}</h1><p className="class-sheet-term">No active term</p></div>
      </section>}
      <details className="class-settings" onToggle={(event) => setSettingsOpen(event.currentTarget.open)}>
        <summary>Class setup</summary>
        {settingsOpen && <ClassSettings classroom={classroom} termId={term?.id} reload={reload} />}
      </details>
    </>}
  </div>;
}

const loadClasses = () => all<Classroom>("academic/classes");

function ClassSettings({ classroom, termId, reload }: { classroom: Classroom; termId: string | undefined; reload: () => void }) {
  const router = useRouter();
  const { data: classes, error } = useResource(loadClasses);
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(undefined);
    try {
      await write(`academic/classes/${classroom.id}`, "PATCH", {
        name: String(fields.get("name")).trim(),
        parallelGroup: String(fields.get("parallelGroup")).trim() || null,
      });
      reload();
    } catch (problem) { setFailure(problem); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    setFailure(undefined);
    try {
      await write(`academic/classes/${classroom.id}`, "DELETE", {});
      router.replace("/staff/classes");
    } catch (problem) { setFailure(problem); }
    finally { setBusy(false); }
  }

  return <div className="class-settings-body">
    <section className="staff-panel staff-stack">
      <h2>Class details</h2>
      <ErrorNotice error={failure ?? error} />
      <form className="staff-inline-form" onSubmit={(event) => void save(event)}>
        <label>Class name<input name="name" required maxLength={100} defaultValue={classroom.name} /></label>
        <label>Year group (optional)<input name="parallelGroup" maxLength={100} defaultValue={classroom.parallelGroup ?? ""} /></label>
        <button className="class-control class-control-primary" disabled={busy}>Save class</button>
      </form>
      {confirmDelete ? <div className="staff-actions">
        <p>Delete {classroom.name}?</p>
        <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => void remove()}>Confirm delete</button>
        <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
      </div> : <button className="class-delete" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete class</button>}
    </section>
    {termId && classes && <ClassTermPanel classroom={classroom} classes={classes} termId={termId} />}
    {!termId && <Notice>Activate a term to set subjects and assign a class teacher.</Notice>}
  </div>;
}
