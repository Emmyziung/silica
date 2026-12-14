"use client";

import { useState, type FormEvent } from "react";
import { getEffectiveRules, previewTermResult } from "../../../server/term-grading-actions";
import { actionData } from "../../../server/portal-errors";
import { ErrorNotice, Notice } from "../../staff-ui";
import { SchemePreview } from "./scheme-editor";
import type { EffectiveRules, GradingOffering, ResultPreview, RuleSource } from "./term-grading-data";
import styles from "./grading.module.css";

export type OfferingOption = GradingOffering & { label: string };

const sourceLabel: Record<RuleSource, string> = {
  SCHOOL: "School default", CLASS: "Class override", SUBJECT: "Subject override", CLASS_SUBJECT: "Class and subject override",
};

export function TermPreview({ termId, offerings }: { termId: string; offerings: OfferingOption[] }) {
  const [offeringId, setOfferingId] = useState("");
  const [rules, setRules] = useState<EffectiveRules>();
  const [preview, setPreview] = useState<ResultPreview["result"]>();
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const offering = offerings.find(({ id }) => id === offeringId);

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!offering) return;
    setError(undefined);
    setPending(true);
    try {
      setRules(actionData(await getEffectiveRules(termId, offering)));
      setPreview(undefined);
    } catch (problem) {
      setRules(undefined);
      setPreview(undefined);
      setError(problem);
    } finally {
      setPending(false);
    }
  }

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!offering || !rules) return;
    const fields = new FormData(event.currentTarget);
    const scores = rules.assessment.components.flatMap(({ key }) => {
      const value = fields.get(key);
      return typeof value === "string" && value !== "" ? [{ componentKey: key, score: Number(value) }] : [];
    });
    setPending(true);
    setError(undefined);
    setPreview(undefined);
    try {
      const response = actionData(await previewTermResult(termId, offering, scores));
      setRules(response.rules);
      setPreview(response.result);
    } catch (problem) {
      setError(problem);
    } finally {
      setPending(false);
    }
  }

  return <section className={styles.list} aria-labelledby="term-preview-title">
    <h3 id="term-preview-title">Effective rules and calculation preview</h3>
    {offerings.length === 0 ? <Notice>Add a subject to a class for this term to preview its rules.</Notice> :
      <form method="post" className="staff-inline-form" onSubmit={(event) => void inspect(event)}>
        <label>Class and subject<select required value={offeringId} disabled={pending} onChange={(event) => {
          setOfferingId(event.target.value); setRules(undefined); setPreview(undefined); setError(undefined);
        }}>
          <option value="">Select a class and subject</option>
          {offerings.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary" disabled={pending}>Show rules</button>
      </form>}
    <ErrorNotice error={error} />
    {pending && <p role="status">Loading grading rules…</p>}
    {rules && <div className={styles.editor}>
      <div className={styles.columns}>
        <div><h4>{rules.assessment.name}</h4><p>{sourceLabel[rules.assessment.source]}</p>
          <SchemePreview input={{ kind: "assessment", definition: rules.assessment }} /></div>
        <div><h4>{rules.grading.name}</h4><p>{sourceLabel[rules.grading.source]}</p>
          <SchemePreview input={{ kind: "grading", definition: rules.grading }} /></div>
      </div>
      <form method="post" className={styles.list} key={rules.assessment.id + ":" + rules.offeringId} onSubmit={(event) => void calculate(event)}>
        <fieldset className={styles.sampleScores} disabled={pending}>
          <legend>Sample scores</legend>
          {rules.assessment.components.map(({ key, name, maximum }) => <label key={key}>{name} (out of {maximum})
            <input name={key} type="number" min="0" max={maximum} step="0.01" onChange={() => setPreview(undefined)} />
          </label>)}
        </fieldset>
        <div className="staff-actions"><button className="staff-button" disabled={pending}>Calculate preview</button></div>
      </form>
      {preview && <Notice kind={preview.status === "COMPLETE" ? "success" : "info"}>
        {preview.status === "COMPLETE" ? `${preview.total}/100 · Grade ${preview.grade} · ${preview.passed ? "Pass" : "Below pass mark"}` :
          `Enter sample marks for ${rules.assessment.components.filter(({ key }) => preview.missingComponents.includes(key)).map(({ name }) => name).join(", ")} to calculate a grade.`}
      </Notice>}
    </div>}
  </section>;
}
