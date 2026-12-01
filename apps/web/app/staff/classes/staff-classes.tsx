"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { all, write } from "../staff-api";
import type { Classroom } from "../staff-api";
import { ErrorNotice, Notice, useResource } from "../staff-ui";
import { useStaff } from "../staff-workspace";
import { ClassTermPanel } from "./class-term-panel";

const loadClasses = () => all<Classroom>("academic/classes");

export function StaffClasses() {
  const { identity } = useStaff();
  return identity.role === "SCHOOL_ADMIN" ? <ClassManagement /> : <Notice>Class setup is available to school administrators.</Notice>;
}

function ClassManagement() {
  const { term } = useStaff();
  const { data: classes, error, reload } = useResource(loadClasses);
  const triedStarter = useRef(false);
  const [selected, setSelected] = useState<string>();
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const classroom = classes?.find(({ id }) => id === selected) ?? classes?.[0];

  useEffect(() => {
    if (classes?.length !== 0 || triedStarter.current) return;
    triedStarter.current = true;
    void write("academic/classes/starter", "POST", {}).then(reload, setFailure);
  }, [classes, reload]);

  async function save(event: FormEvent<HTMLFormElement>, current?: Classroom) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name"));
    const parallelGroup = String(fields.get("parallelGroup")).trim() || null;
    setBusy(true); setFailure(undefined);
    try {
      const saved = await write<Classroom>(current ? `academic/classes/${current.id}` : "academic/classes", current ? "PATCH" : "POST", { name, parallelGroup });
      setSelected(saved.id);
      if (!current) form.reset();
      reload();
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  async function remove(current: Classroom) {
    if (!window.confirm(`Delete ${current.name}?`)) return;
    setBusy(true); setFailure(undefined);
    try {
      await write(`academic/classes/${current.id}`, "DELETE", {});
      setSelected(undefined);
      reload();
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <div className="staff-page staff-stack">
    <h1>Classes</h1>
    <ErrorNotice error={failure ?? error} />
    <details className="staff-panel">
      <summary>Add class</summary>
      <form className="staff-inline-form staff-form-top" onSubmit={(event) => void save(event)}>
        <label>Class name<input name="name" required maxLength={100} /></label>
        <label>Year group (optional)<input name="parallelGroup" maxLength={100} placeholder="e.g. JSS 1" /></label>
        <button className="staff-button" disabled={busy}>Create class</button>
      </form>
    </details>
    {classes && classes.length > 0 && <section className="staff-panel staff-stack">
      <h2>All classes</h2>
      <ul className="staff-class-tabs" aria-label="Classes">
        {classes.map(({ id, name }) => <li key={id}><button className="staff-button staff-button-secondary" aria-pressed={classroom?.id === id}
          onClick={() => { setSelected(id); setFailure(undefined); }}>{name}</button></li>)}
      </ul>
    </section>}
    {classroom && <>
      <section className="staff-panel staff-stack" key={classroom.id}>
        <h2>{classroom.name}</h2>
        <form className="staff-inline-form" onSubmit={(event) => void save(event, classroom)}>
          <label>Class name<input name="name" required maxLength={100} defaultValue={classroom.name} /></label>
          <label>Year group (optional)<input name="parallelGroup" maxLength={100} defaultValue={classroom.parallelGroup ?? ""} /></label>
          <button className="staff-button" disabled={busy}>Save class</button>
          <button className="staff-text-button" type="button" disabled={busy} onClick={() => void remove(classroom)}>Delete class</button>
        </form>
      </section>
      {term ? <ClassTermPanel key={`${term.id}/${classroom.id}`} classroom={classroom} classes={classes ?? []} termId={term.id} /> :
        <Notice>Activate a term to set subjects, assign a class teacher, and review submitted results.</Notice>}
    </>}
  </div>;
}
