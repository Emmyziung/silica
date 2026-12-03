"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { editClass, deleteClass } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import { ErrorNotice, Notice } from "../staff-ui";
import { ClassTermPanel, type ClassTermData } from "./class-term-panel";

export function ClassSettings({ termId, ...data }: ClassTermData & { termId: string | undefined }) {
  const { classroom } = data;
  const router = useRouter();
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(undefined);
    try {
      actionData(await editClass(classroom.id, String(fields.get("name")).trim(), String(fields.get("parallelGroup")).trim() || null));
    } catch (problem) { setFailure(problem); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    setFailure(undefined);
    try {
      actionData(await deleteClass(classroom.id));
      router.replace("/staff/classes");
    } catch (problem) { setFailure(problem); }
    finally { setBusy(false); }
  }

  return <div className="class-settings-body">
    <section className="staff-panel staff-stack">
      <h2>Class details</h2>
      <ErrorNotice error={failure} />
      <form method="post" className="staff-inline-form" onSubmit={(event) => void save(event)}>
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
    {termId ? <ClassTermPanel {...data} termId={termId} /> : <Notice>Activate a term to set subjects and assign a class teacher.</Notice>}
  </div>;
}
