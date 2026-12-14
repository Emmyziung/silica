"use client";

import { useRef, useState, type FormEvent } from "react";
import { saveScheme } from "../../../server/grading-actions";
import { actionData } from "../../../server/portal-errors";
import { ErrorNotice } from "../../staff-ui";
import type { SchemeInput } from "./scheme-data";
import styles from "./grading.module.css";

type Row = { id: number; label: string; mark: string; key?: string };

export const defaultAssessment: SchemeInput = {
  kind: "assessment", definition: { name: "", components: [
    { key: "ca", name: "Continuous assessment", maximum: 40 }, { key: "exam", name: "Exam", maximum: 60 },
  ] },
};

export const defaultGrading: SchemeInput = {
  kind: "grading", definition: { name: "", passMark: 50, bands: [
    { label: "A", minimum: 70 }, { label: "B", minimum: 60 }, { label: "C", minimum: 50 },
    { label: "D", minimum: 40 }, { label: "F", minimum: 0 },
  ] },
};

function mark(value: string) {
  return /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/u.test(value) && Number(value) <= 100 ? Math.round(Number(value) * 100) : NaN;
}

function componentKey(name: string, used: Set<string>) {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
  const base = (/^[a-z]/u.test(slug) ? slug : `component-${slug}`).replace(/-$/u, "").slice(0, 60);
  let candidate = base;
  for (let suffix = 2; used.has(candidate); suffix++) candidate = `${base}-${suffix}`;
  used.add(candidate);
  return candidate;
}

function definitions(input: SchemeInput, name: string, rows: Row[], passMark: string): SchemeInput {
  const values = rows.map((row) => ({ ...row, label: row.label.trim(), hundredths: mark(row.mark) }));
  if (!name.trim()) throw new Error("Enter a scheme name.");
  if (!values.length || values.some(({ label, hundredths }) => !label || !Number.isFinite(hundredths))) {
    throw new Error("Name each row and enter a mark between 0 and 100 with up to two decimal places.");
  }
  if (input.kind === "assessment") {
    if (values.some(({ hundredths }) => hundredths <= 0)) throw new Error("Each component must be worth more than zero marks.");
    if (values.reduce((total, { hundredths }) => total + hundredths, 0) !== 10_000) throw new Error("Component maximums must add up to 100.");
    const used = new Set(rows.flatMap(({ key }) => key ? [key] : []));
    return { kind: "assessment", definition: { name, components: values.map(({ label, hundredths, key }) =>
      ({ key: key ?? componentKey(label, used), name: label, maximum: hundredths / 100 })) } };
  }
  const pass = mark(passMark);
  if (!Number.isFinite(pass)) throw new Error("Enter a pass mark between 0 and 100 with up to two decimal places.");
  if (new Set(values.map(({ label }) => label.toLowerCase())).size !== values.length) throw new Error("Use a different label for each grade.");
  const cutoffs = new Set(values.map(({ hundredths }) => hundredths));
  if (!cutoffs.has(0) || cutoffs.size !== values.length) throw new Error("Use a different cutoff for each grade and include one cutoff at zero.");
  return { kind: "grading", definition: { name, passMark: pass / 100, bands: values.map(({ label, hundredths }) =>
    ({ label, minimum: hundredths / 100 })) } };
}

export function SchemePreview({ input }: { input: SchemeInput }) {
  return input.kind === "assessment" ?
    <ul className={styles.preview}>
      {input.definition.components.map(({ key, name, maximum }) => <li key={key}><span>{name}</span><strong>{maximum} marks</strong></li>)}
    </ul> :
    <>
      <p>Pass mark <strong>{input.definition.passMark}%</strong></p>
      <ul className={styles.preview}>
        {[...input.definition.bands].sort((a, b) => b.minimum - a.minimum).map(({ label, minimum }, index) =>
          <li key={index}><span>{label}</span><strong>{minimum}% and above</strong></li>)}
      </ul>
    </>;
}

export function SchemeEditor({ input, id, onSave, onCancel }: {
  input: SchemeInput;
  id: string | undefined;
  onSave: () => void;
  onCancel: () => void;
}) {
  const assessment = input.kind === "assessment";
  const [rows, setRows] = useState<Row[]>(() => input.kind === "assessment"
    ? input.definition.components.map(({ key, name, maximum }, index) => ({ id: index, key, label: name, mark: String(maximum) }))
    : input.definition.bands.map(({ label, minimum }, index) => ({ id: index, label, mark: String(minimum) })));
  const nextRow = useRef(rows.length);
  const [name, setName] = useState(input.definition.name);
  const [passMark, setPassMark] = useState(input.kind === "grading" ? String(input.definition.passMark) : "");
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const total = rows.reduce((sum, row) => sum + (mark(row.mark) || 0), 0) / 100;

  function update(id: number, field: "label" | "mark", value: string) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, [field]: value } : row));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setPending(true);
    try {
      actionData(await saveScheme(definitions(input, name, rows, passMark), id));
      onSave();
    } catch (problem) {
      setError(problem);
    } finally {
      setPending(false);
    }
  }

  return <form className={styles.editor} onSubmit={(event) => void submit(event)} method="post">
    <h4>{id ? "Edit draft" : `New ${input.kind} scheme`}</h4>
    <ErrorNotice error={error} />
    <fieldset disabled={pending} className={styles.fields}>
      <label>Scheme name<input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} autoFocus /></label>
      {!assessment && <label>Pass mark (%)<input type="number" min="0" max="100" step="0.01" required value={passMark}
        onChange={(event) => setPassMark(event.target.value)} /></label>}
      <div className={styles.fields}>
        {rows.map((row, index) => <div className={styles.row} key={row.id}>
          <label>{assessment ? "Component" : "Grade"} {index + 1}<input required maxLength={assessment ? 100 : 32}
            value={row.label} onChange={(event) => update(row.id, "label", event.target.value)} /></label>
          <label>{assessment ? "Maximum marks" : "Minimum score (%)"}<input required min={assessment ? "0.01" : "0"}
            max="100" step="0.01" type="number" value={row.mark} onChange={(event) => update(row.id, "mark", event.target.value)} /></label>
          <button className="staff-button staff-button-secondary" type="button" disabled={rows.length === 1}
            aria-label={`Remove ${assessment ? "component" : "grade"} ${index + 1}`}
            onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}>Remove</button>
        </div>)}
      </div>
      <div className="staff-actions">
        <button className="staff-button staff-button-secondary" type="button" disabled={rows.length >= 100}
          onClick={() => { const id = nextRow.current++; setRows((current) => [...current, { id, label: "", mark: "" }]); }}>
          {assessment ? "Add component" : "Add grade"}
        </button>
        {assessment ? <span role="status">{total} / 100 marks</span> : <span>Include one grade starting at 0%.</span>}
      </div>
    </fieldset>
    <div className="staff-actions">
      <button className="staff-button" disabled={pending}>{pending ? "Saving…" : "Save draft"}</button>
      <button type="button" className="staff-button staff-button-secondary" disabled={pending} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
