"use client";

import { useState } from "react";
import { copyPublishedScheme, publishScheme } from "../../../server/grading-actions";
import { actionData } from "../../../server/portal-errors";
import { ErrorNotice, Notice } from "../../staff-ui";
import { defaultAssessment, defaultGrading, SchemeEditor, SchemePreview } from "./scheme-editor";
import type { AssessmentScheme, GradingScheme, SchemeInput, SchemeMetadata } from "./scheme-data";
import styles from "./grading.module.css";

type Scheme = SchemeInput & SchemeMetadata;
type Editor = { input: SchemeInput; id?: string };

function SchemeList({ title, initial, schemes }: { title: string; initial: SchemeInput; schemes: Scheme[] }) {
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState<string>();
  const [message, setMessage] = useState("");
  const heading = `${initial.kind}-schemes-title`;

  function edit(next?: Editor) {
    setEditor(next);
    setError(undefined);
    setMessage("");
  }

  async function change(scheme: Scheme) {
    const copy = Boolean(scheme.publishedAt);
    if (!copy && !window.confirm(`Publish ${scheme.definition.name}? To change its rules later, create a new version.`)) return;
    setPending(scheme.id);
    setError(undefined);
    setMessage("");
    try {
      if (copy) {
        const draft = actionData(await copyPublishedScheme(scheme.kind, scheme.id));
        const input: SchemeInput = "components" in draft ? { kind: "assessment", definition: draft } : { kind: "grading", definition: draft };
        setEditor({ input, id: draft.id });
        setMessage("New draft created. Edit the copy below.");
      } else {
        actionData(await publishScheme(scheme.kind, scheme.id));
        setMessage(`${scheme.definition.name} was published and can now be applied to terms.`);
      }
    } catch (problem) {
      setError(problem);
    } finally {
      setPending(undefined);
    }
  }

  return <section aria-labelledby={heading} className={styles.list}>
    <header className={styles.heading}>
      <h3 id={heading}>{title}</h3>
      <button type="button" className="staff-button staff-button-secondary" disabled={Boolean(editor || pending)}
        onClick={() => edit({ input: initial })}>Create {initial.kind} scheme</button>
    </header>
    <ErrorNotice error={error} />
    {message && <Notice kind="success">{message}</Notice>}
    {editor && <SchemeEditor key={editor.id ?? "new"} input={editor.input} id={editor.id}
      onCancel={() => edit()} onSave={() => { setEditor(undefined); setMessage("Draft saved. Review its rules before publishing."); }} />}
    {schemes.length === 0 && <Notice>No {initial.kind} schemes yet.</Notice>}
    {schemes.map((scheme) => <details className={styles.scheme} key={scheme.id}>
      <summary><strong>{scheme.definition.name}</strong><span>{scheme.publishedAt ? "Published" : "Draft"}</span></summary>
      <div className={styles.schemeBody}>
        <SchemePreview input={scheme} />
        <div className="staff-actions">
          {!scheme.publishedAt && <button type="button" className="staff-button staff-button-secondary" disabled={Boolean(editor || pending)}
            onClick={() => edit({ input: scheme, id: scheme.id })}>Edit draft</button>}
          <button type="button" className="staff-button staff-button-secondary" disabled={Boolean(editor || pending)}
            onClick={() => void change(scheme)}>
            {pending === scheme.id ? "Working…" : scheme.publishedAt ? "Create new version" : "Publish scheme"}
          </button>
        </div>
      </div>
    </details>)}
  </section>;
}

export function SchemeManagement({ assessments, grading }: { assessments: AssessmentScheme[]; grading: GradingScheme[] }) {
  return <section id="grading-management" aria-labelledby="grading-title" className={`staff-panel staff-stack ${styles.management}`}>
    <header>
      <h2 id="grading-title">Assessment and grading schemes</h2>
      <p>Review and publish the rules your school can use to calculate results.</p>
    </header>
    <div className={styles.columns}>
      <SchemeList title="Assessment" initial={defaultAssessment} schemes={assessments.map((scheme) => ({
        kind: "assessment", definition: scheme, id: scheme.id, publishedAt: scheme.publishedAt,
      }))} />
      <SchemeList title="Grading" initial={defaultGrading} schemes={grading.map((scheme) => ({
        kind: "grading", definition: scheme, id: scheme.id, publishedAt: scheme.publishedAt,
      }))} />
    </div>
  </section>;
}
