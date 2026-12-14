"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { saveTermGrading } from "../../../server/term-grading-actions";
import { actionData } from "../../../server/portal-errors";
import type { GradingConfiguration, Term } from "../../staff-api";
import { ErrorNotice, Notice } from "../../staff-ui";
import type { GradingScope, RuleSource } from "./term-grading-data";
import { TermPreview, type OfferingOption } from "./term-preview";
import styles from "./grading.module.css";

export type CatalogOption = { id: string; name: string; archivedAt: string | null };
type SchemeOption = { id: string; name: string };
type Schemes = { assessments: SchemeOption[]; grading: SchemeOption[] };
type OverrideScope = Exclude<RuleSource, "SCHOOL">;

function SelectionForm({ termId, scope, current, published, readOnly, onSave }: {
  termId: string;
  scope: GradingScope;
  current: GradingConfiguration | undefined;
  published: Schemes;
  readOnly: boolean;
  onSave: () => void;
}) {
  const defaults = scope.classId === null && scope.subjectId === null;
  const [assessment, setAssessment] = useState(current?.assessmentSchemeId ?? "");
  const [grading, setGrading] = useState(current?.gradingSchemeId ?? "");
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const assessmentName = published.assessments.find(({ id }) => id === assessment)?.name;
  const gradingName = published.grading.find(({ id }) => id === grading)?.name;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setMessage("");
    setPending(true);
    try {
      actionData(await saveTermGrading(termId, { ...scope, assessmentSchemeId: assessment || null, gradingSchemeId: grading || null }));
      onSave();
      setMessage(!defaults && !assessment && !grading ? "Override cleared. Both rules now inherit." : "Grading configuration saved.");
    } catch (problem) {
      setError(problem);
    } finally {
      setPending(false);
    }
  }

  if (readOnly) return <dl className={styles.fields}>
    <div><dt>Assessment scheme</dt><dd>{assessmentName ?? (defaults ? "Unassigned" : "Inherited")}</dd></div>
    <div><dt>Grading scheme</dt><dd>{gradingName ?? (defaults ? "Unassigned" : "Inherited")}</dd></div>
  </dl>;

  return <form className={styles.fields} method="post" onSubmit={(event) => void submit(event)}>
    <div className={styles.columns}>
      <label>Assessment scheme<select required={defaults} value={assessment} disabled={pending} onChange={(event) => setAssessment(event.target.value)}>
        <option value="">{defaults ? "Select a published assessment scheme" : "Inherit assessment rules"}</option>
        {published.assessments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Grading scheme<select required={defaults} value={grading} disabled={pending} onChange={(event) => setGrading(event.target.value)}>
        <option value="">{defaults ? "Select a published grading scheme" : "Inherit grading rules"}</option>
        {published.grading.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </div>
    <ErrorNotice error={error} />
    {message && <Notice kind="success">{message}</Notice>}
    <div className="staff-actions">
      <button className="staff-button" disabled={pending || (defaults && (!assessment || !grading))}>
        {pending ? "Saving…" : defaults ? "Save school defaults" : "Save override"}
      </button>
    </div>
  </form>;
}

export function TermGradingControls({ term, configurations, published, classes, subjects, offerings }: {
  term: Term;
  configurations: GradingConfiguration[];
  published: Schemes;
  classes: CatalogOption[];
  subjects: CatalogOption[];
  offerings: OfferingOption[];
}) {
  const closed = term.status === "CLOSED";
  const [override, setOverride] = useState<OverrideScope>("CLASS");
  const [targetId, setTargetId] = useState("");
  const [previewRevision, setPreviewRevision] = useState(0);
  const defaults = configurations.find(({ classId, subjectId }) => !classId && !subjectId);
  const overrides = configurations.filter(({ classId, subjectId }) => classId || subjectId);
  const currentOffering = offerings.find(({ id }) => id === targetId);
  const scope: GradingScope = {
    classId: override === "CLASS" ? targetId || null : override === "CLASS_SUBJECT" ? currentOffering?.classId ?? null : null,
    subjectId: override === "SUBJECT" ? targetId || null : override === "CLASS_SUBJECT" ? currentOffering?.subjectId ?? null : null,
  };
  const currentOverride = overrides.find(({ classId, subjectId }) => classId === scope.classId && subjectId === scope.subjectId);
  const targets = override === "CLASS_SUBJECT" ? offerings.map(({ id, label }) => ({ id, name: label })) :
    override === "CLASS" ? classes.filter(({ archivedAt, id }) => !archivedAt || overrides.some(({ classId }) => classId === id)) :
      subjects.filter(({ archivedAt, id }) => !archivedAt || overrides.some(({ subjectId }) => subjectId === id));
  const saved = () => setPreviewRevision((revision) => revision + 1);

  return <div className={styles.fields}>
    {closed && <Notice>This term is closed. Its saved rules and previews are read-only.</Notice>}
    <section className={styles.editor} aria-labelledby="school-defaults-title">
      <h3 id="school-defaults-title">School-wide defaults</h3>
      {!closed && (!published.assessments.length || !published.grading.length) &&
        <Notice>Publish an assessment scheme and a grading scheme before setting the defaults. <Link href="#grading-management">Manage schemes</Link></Notice>}
      <SelectionForm termId={term.id} scope={{ classId: null, subjectId: null }} current={defaults}
        published={published} readOnly={closed} onSave={saved} />
    </section>

    <details className={styles.scheme}>
      <summary><strong>Advanced overrides</strong></summary>
      <div className={styles.schemeBody}>
        {overrides.length === 0 ? <p>No overrides saved for this term.</p> :
          <ul className={styles.preview}>
            {overrides.map((config) => {
              const names = [classes.find(({ id }) => id === config.classId)?.name, subjects.find(({ id }) => id === config.subjectId)?.name].filter(Boolean);
              const assessment = published.assessments.find(({ id }) => id === config.assessmentSchemeId)?.name ?? "Inherited";
              const grading = published.grading.find(({ id }) => id === config.gradingSchemeId)?.name ?? "Inherited";
              return <li key={config.id}><strong>{names.join(" · ") || "Archived scope"}</strong>
                <span>Assessment {assessment} · Grading {grading}</span></li>;
            })}
          </ul>}
        {!closed && <>
          <p>Choose a class, subject, or both. Each rule can inherit independently. Select inheritance for both rules to clear an override.</p>
          <div className={styles.columns}>
            <label>Applies to<select value={override} onChange={(event) => {
              setOverride(event.target.value as OverrideScope); setTargetId("");
            }}>
              <option value="CLASS">Class</option><option value="SUBJECT">Subject</option><option value="CLASS_SUBJECT">Class and subject</option>
            </select></label>
            <label>Override target<select value={targetId} onChange={(event) => setTargetId(event.target.value)}>
              <option value="">{targets.length ? "Choose a target" : "No targets available for this term"}</option>
              {targets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          </div>
          {(scope.classId || scope.subjectId) && <SelectionForm key={override + ":" + targetId} termId={term.id}
            scope={scope} current={currentOverride} published={published} readOnly={false} onSave={saved} />}
        </>}
      </div>
    </details>

    <TermPreview key={previewRevision} termId={term.id} offerings={offerings} />
  </div>;
}
