import { all } from "../../../server/express";
import { pageData } from "../../../server/session";
import { termPath, type GradingConfiguration, type Term } from "../../staff-api";
import { Notice } from "../../staff-ui";
import type { AssessmentScheme, GradingScheme } from "./scheme-data";
import type { GradingOffering } from "./term-grading-data";
import { TermGradingControls, type CatalogOption } from "./term-grading-controls";
import styles from "./grading.module.css";

export async function TermGrading({ term, terms, assessments, grading }: {
  term: Term | undefined;
  terms: Term[];
  assessments: AssessmentScheme[];
  grading: GradingScheme[];
}) {
  const published = { assessments: assessments.filter(({ publishedAt }) => publishedAt),
    grading: grading.filter(({ publishedAt }) => publishedAt) };
  const config = term ? await pageData("staff", async () => {
    const path = termPath(term.id);
    const [configurations, offerings, classes, subjects] = await Promise.all([
      all<GradingConfiguration>(path + "/grading-configuration"),
      all<GradingOffering>(path + "/subject-offerings"),
      all<CatalogOption>("academic/classes?includeArchived=true"),
      all<CatalogOption>("academic/subjects?includeArchived=true"),
    ]);
    const classNames = new Map(classes.map(({ id, name }) => [id, name]));
    const subjectNames = new Map(subjects.map(({ id, name }) => [id, name]));
    const options = offerings.map((offering) => ({
      ...offering, label: `${classNames.get(offering.classId) ?? "Archived class"} · ${subjectNames.get(offering.subjectId) ?? "Archived subject"}`,
    })).sort((a, b) => a.label.localeCompare(b.label));
    return { configurations, offerings: options, classes, subjects };
  }) : undefined;

  return <section id="term-grading" aria-labelledby="term-grading-title" className={`staff-panel staff-stack ${styles.management}`}>
    <h2 id="term-grading-title">Term grading configuration</h2>
    {term && config ? <>
      <form action="/staff/setup#term-grading" method="get" className="staff-inline-form">
        <label>Academic term<select name="gradingTerm" defaultValue={term.id}>
          {terms.map(({ id, name, status, startsOn }) => <option key={id} value={id}>{name} · {startsOn} · {status.toLowerCase()}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary">View term</button>
      </form>
      <TermGradingControls key={term.id} term={term} published={published} {...config} />
    </> : <Notice>Schedule an academic term before configuring its grading rules.</Notice>}
  </section>;
}
