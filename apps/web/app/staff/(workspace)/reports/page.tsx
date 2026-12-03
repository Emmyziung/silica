import Link from "next/link";
import { redirect } from "next/navigation";
import { read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { entryPath } from "../../staff-api";
import { Notice } from "../../staff-ui";
import type { ReportClass } from "../../classes/report-api";

export default async function ClassTeacherReports() {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role === "SCHOOL_ADMIN") redirect("/staff/classes");
  if (!term) return <Notice>Activate a term to view class reports.</Notice>;
  const classes = await pageData("staff", () => read<ReportClass[]>(entryPath(term.id) + "/report-classes"));
  return <section className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Class reports</h1><p>{term.name}</p></div></header>
    {classes.length > 0 ? <ul className="staff-list">
      {classes.map(({ id, name }) => <li className="staff-list-row" key={id}>
        <strong>{name}</strong><Link className="staff-button staff-button-secondary" prefetch={false}
          href={`/staff/classes/${id}`} aria-label={`Open reports for ${name}`}>View reports</Link>
      </li>)}
    </ul> : <Notice>You do not have a class-teacher assignment this term.</Notice>}
  </section>;
}
