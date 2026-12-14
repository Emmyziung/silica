import Link from "next/link";
import { list, read } from "../server/express";
import { pageData, pageNumber } from "../server/session";
import { resultHref } from "./result-navigation";
import { resultTermContext } from "./result-term";
import { entryPath, formatDate, studentName, type Publication, type ResultWorkspace, type Rules } from "./staff-api";
import { Notice, PageControls } from "./staff-ui";

export type PublicationSearch = { term?: string; page?: string; from?: string; to?: string };

function version(input: string | undefined, latest: number, fallback: number) {
  if (!input || !/^\d+$/u.test(input)) return fallback;
  const number = Number(input);
  return Number.isSafeInteger(number) && number >= 1 && number <= latest ? number : fallback;
}

export async function PublicationHistory({ offeringId, enrollmentId, search }: {
  offeringId: string; enrollmentId: string; search: PublicationSearch;
}) {
  const { term, school } = await resultTermContext(search.term);
  if (!term) return <Notice>There are no result terms to open.</Notice>;
  const resultPage = `/staff/results/${offeringId}/${enrollmentId}`;
  const offeringPath = entryPath(term.id) + "/offerings/" + encodeURIComponent(offeringId);
  const resultPath = offeringPath + "/results/" + encodeURIComponent(enrollmentId);
  const row = await pageData("staff", () => read<ResultWorkspace>(resultPath + "/workspace"));
  const latest = row.officialPublication?.version ?? 0;
  const page = pageNumber(search.page);
  const from = version(search.from, latest, Math.max(1, latest - 1));
  const to = version(search.to, latest, latest);
  const publicationsPath = resultPath + "/publications";
  const [history, comparison] = await pageData("staff", () => Promise.all([
    latest ? list<Publication>(publicationsPath, page) : null,
    latest > 1 && from !== to ? Promise.all([
      read<Publication>(publicationsPath + "/" + from),
      read<Publication>(publicationsPath + "/" + to),
      read<Rules>(offeringPath + "/rules"),
    ]) : null,
  ]));
  const historyPage = resultPage + "/history";
  return <div className="staff-stack staff-page">
    <Link prefetch={false} className="staff-back" href={resultHref(resultPage, term.id)}>Back to result</Link>
    <header className="staff-page-heading">
      <div><p className="staff-kicker">{row.offering.classroom.name} · {row.offering.subject.name}</p>
        <h1>Publication history</h1><p>{studentName(row.student)} · {term.name}</p></div>
    </header>
    <section className="staff-panel staff-stack" aria-labelledby="published-versions">
      <h2 id="published-versions">Published versions</h2>
      {history ? <>
        <ul className="staff-list">
          {history.data.map((entry) => <li className="staff-list-row" key={entry.version}>
            <div><strong>Version {entry.version}{entry.version === latest ? " · Current official" : ""}</strong>
              <p>{formatDate(entry.publishedAt, school.timezone)} ({school.timezone})</p></div>
            <span>{entry.total} · Grade {entry.grade}</span>
            {entry.version !== latest && <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(historyPage, term.id, {
              page: String(page), from: String(entry.version), to: String(latest),
            }) + "#compare-publications"}>Compare with current</Link>}
          </li>)}
        </ul>
        {!history.data.length && <Notice>This page has no published versions.</Notice>}
        <PageControls {...history.meta} pageHref={(number) => resultHref(historyPage, term.id, {
          from: String(from), to: String(to), page: String(number),
        })} />
      </> : <Notice>This result has no official publication yet.</Notice>}
    </section>
    {latest > 1 && <section className="staff-panel staff-stack" id="compare-publications" aria-labelledby="compare-title">
      <h2 id="compare-title">Compare official versions</h2>
      <form className="staff-inline-form" action={historyPage + "#compare-publications"} method="get">
        <input type="hidden" name="term" value={term.id} /><input type="hidden" name="page" value={page} />
        <label>First version<input type="number" name="from" min={1} max={latest} defaultValue={from} required /></label>
        <label>Second version<input type="number" name="to" min={1} max={latest} defaultValue={to} required /></label>
        <button className="staff-button staff-button-secondary">Compare versions</button>
      </form>
      {comparison ? <PublicationComparison from={comparison[0]} to={comparison[1]} rules={comparison[2]} timezone={school.timezone} /> :
        <Notice>Select two different versions to compare.</Notice>}
    </section>}
  </div>;
}

function PublicationComparison({ from, to, rules, timezone }: { from: Publication; to: Publication; rules: Rules; timezone: string }) {
  const first = new Map(from.scores.map(({ componentKey, score }) => [componentKey, score]));
  const second = new Map(to.scores.map(({ componentKey, score }) => [componentKey, score]));
  const rows = [
    ...rules.assessment.components.map(({ key, name, maximum }) => ({
      id: `component-${key}`, label: `${name} (out of ${maximum})`, before: first.get(key) ?? "—", after: second.get(key) ?? "—",
    })),
    { id: "total", label: "Total", before: from.total, after: to.total },
    { id: "grade", label: "Grade", before: from.grade, after: to.grade },
  ];
  return <table className="staff-comparison-table" aria-label="Official result version comparison">
    <thead><tr><th scope="col">Result field</th><th scope="col">Version {from.version}</th><th scope="col">Version {to.version}</th><th scope="col">Change</th></tr></thead>
    <tbody>{rows.map(({ id, label, before, after }) => <tr key={id}>
      <th scope="row">{label}</th><td>{before}</td><td>{after}</td>
      <td>{before === after ? "Same" : typeof before === "number" && typeof after === "number" ?
        new Intl.NumberFormat("en", { signDisplay: "always", maximumFractionDigits: 2 }).format(after - before) : "Changed"}</td>
    </tr>)}<tr><th scope="row">Published ({timezone})</th><td>{formatDate(from.publishedAt, timezone)}</td>
      <td>{formatDate(to.publishedAt, timezone)}</td><td>—</td></tr></tbody>
  </table>;
}
