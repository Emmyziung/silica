import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "./sign-out-button";
import { formatDate, studentName, type Student } from "./staff/staff-api";
import { Notice } from "./staff/staff-ui";

type Marks = {
  version: number; publishedAt: string; grade: string; total: number;
  components: { name: string; maximum: number; score: number | null }[];
};
export type FamilyResultsData = {
  student: Student;
  terms: { id: string; name: string; session: { id: string; name: string } }[];
  selected: string | null;
  placements: {
    id: string; endedAt: string | null; classroom: string; marksUpdated: boolean;
    reportCards: { version: number; issuedAt: string }[];
    results: { id: string; subject: string; versions: Marks[] }[];
  }[];
};

function MarkDetails({ marks, timezone }: { marks: Marks; timezone: string }) {
  return <div>
    <p>{formatDate(marks.publishedAt, timezone)} · {marks.total} / 100 · {marks.grade}</p>
    <ul>{marks.components.map(({ name, score, maximum }) => <li key={name}>{name} · {score ?? "—"} / {maximum}</li>)}</ul>
  </div>;
}

export function FamilyResults({ portal, data, timezone, children }: {
  portal: "parent" | "student"; data: FamilyResultsData | null; timezone: string; children?: ReactNode;
}) {
  const sessionTerms = new Map<string, { name: string; terms: FamilyResultsData["terms"] }>();
  for (const term of data?.terms ?? []) {
    const session = sessionTerms.get(term.session.id);
    if (session) session.terms.push(term);
    else sessionTerms.set(term.session.id, { name: term.session.name, terms: [term] });
  }
  const term = data?.terms.find(({ id }) => id === data.selected);
  const studentPath = portal === "parent" && data ? "/" + encodeURIComponent(data.student.id) : "";
  return <main className="staff-content staff-stack staff-page">
    <header className="staff-page-heading"><h1>{portal === "parent" ? "Parent results" : "Student results"}</h1><SignOutButton portal={portal} /></header>
    {children}
    {!data && <Notice>{portal === "parent" ? "Your school hasn’t linked any students to this account yet." :
      "Your school hasn’t linked a student record to this account yet."}</Notice>}
    {data && <>
      <section className="staff-panel staff-stack">
        {portal === "student" && <h2>{studentName(data.student)}</h2>}
        {term && <form className="staff-inline-form" action={"/" + portal}>
          {portal === "parent" && <input type="hidden" name="student" value={data.student.id} />}
          <label>Session and term<select name="term" defaultValue={term.id}>
            {[...sessionTerms].map(([id, session]) => <optgroup key={id} label={session.name}>
              {session.terms.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </optgroup>)}
          </select></label>
          <button className="staff-button staff-button-secondary">View term</button>
        </form>}
        {!term && <Notice>The school has yet to publish results for this student.</Notice>}
      </section>
      {data.placements.map(({ id, endedAt, classroom, results, reportCards, marksUpdated }) => {
        const latest = reportCards[0];
        const cardHref = (version: number) => "/" + portal + "/report-cards" + studentPath + "/" + encodeURIComponent(id) +
          "?" + new URLSearchParams({ version: String(version), ...(term ? { term: term.id } : {}) });
        return <section className="staff-panel staff-stack" key={id}>
          <h2>{classroom}{endedAt ? " · Previous placement" : ""}</h2>
          <h3>Report card</h3>
          {latest ? <>
            <div className="staff-actions">
              <Link prefetch={false} className="staff-button staff-button-secondary" href={cardHref(latest.version)}>View report card</Link>
              <span>Version {latest.version} · Issued {formatDate(latest.issuedAt, timezone)}</span>
            </div>
            {marksUpdated && <Notice>Official marks have changed since this report card was issued. The latest marks appear below.</Notice>}
            {reportCards.length > 1 && <details><summary>Earlier report cards</summary>
              <ul>{reportCards.slice(1).map(({ version, issuedAt }) => <li key={version}>
                <Link prefetch={false} href={cardHref(version)}>Version {version} · {formatDate(issuedAt, timezone)}</Link>
              </li>)}</ul>
            </details>}
          </> : <p>The school has yet to issue a printable report card for this placement.</p>}
          <h3>Official marks</h3>
          <ul className="staff-list">{results.map(({ id: resultId, subject, versions }) => {
            const [current, ...earlier] = versions;
            if (!current) return null;
            return <li className="staff-list-row" key={resultId}><div className="staff-stack">
              <strong>{subject}</strong>
              <span>{current.total} / 100 · {current.grade}</span>
              <details><summary>Current marks · Version {current.version}</summary><MarkDetails marks={current} timezone={timezone} /></details>
              {earlier.length > 0 && <details><summary>Publication history</summary>
                <ol>{earlier.map((marks) => <li key={marks.version}><strong>Version {marks.version}</strong>
                  <MarkDetails marks={marks} timezone={timezone} /></li>)}</ol>
              </details>}
            </div></li>;
          })}</ul>
        </section>;
      })}
    </>}
  </main>;
}
