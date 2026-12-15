import Link from "next/link";
import { operatorSignOut } from "../server/operator-auth-actions";
import { requireOperator } from "../server/operator-session";
import { list } from "../server/express";
import { pageNumber } from "../server/session";
import type { Page } from "../staff/staff-api";
import { displayDate, schoolStatusLabels, type OperatorSchool, type SchoolStatus } from "./platform-data";

export default async function PlatformHome({ searchParams }: {
  searchParams: Promise<{ search?: string; view?: string; page?: string }>;
}) {
  await requireOperator();
  const params = await searchParams;
  const search = typeof params.search === "string" ? params.search.trim().slice(0, 160) : "";
  const view = typeof params.view === "string" ? params.view : "PENDING_PLATFORM_APPROVAL";
  const page = pageNumber(params.page);
  const filters = new URLSearchParams();
  if (search) filters.set("search", search);
  if (view === "reopening") filters.set("queue", view);
  else if (Object.hasOwn(schoolStatusLabels, view)) filters.set("status", view);
  const schools = await list<OperatorSchool>(`schools?${filters}`, page, 25, "platform") as Page<OperatorSchool> & {
    meta: { statuses: Partial<Record<SchoolStatus, number>>; reopeningCount: number };
  };
  const href = (selected: string, nextPage = 1) => `/platform?${new URLSearchParams({ view: selected, search, page: String(nextPage) })}`;
  return <div className="staff-stack">
    <header className="staff-page-heading"><h1>Platform operations</h1>
      <div className="staff-actions"><Link href="/platform/billing">Billing reconciliation</Link>
        <form action={operatorSignOut}><button className="staff-button staff-button-secondary">Sign out</button></form></div>
    </header>
    <section className="staff-panel staff-stack" aria-label="School queue">
      <form action="/platform" className="staff-actions">
        <label>School name or address<input name="search" defaultValue={search} maxLength={160} /></label>
        <input type="hidden" name="view" value={view} />
        <button className="staff-button staff-button-secondary">Search schools</button>
      </form>
      <nav className="staff-actions" aria-label="School status">
        <Link href={href("")} aria-current={view === "" ? "page" : undefined}>All schools</Link>
        <Link href={href("reopening")} aria-current={view === "reopening" ? "page" : undefined}>Reopening requests ({schools.meta.reopeningCount})</Link>
        {Object.entries(schoolStatusLabels).map(([status, label]) => <Link key={status} href={href(status)}
          aria-current={view === status ? "page" : undefined}>{label} ({schools.meta.statuses[status as SchoolStatus] ?? 0})</Link>)}
      </nav>
      {schools.data.length === 0 ? <p>No schools match this view.</p> : <div className="staff-table-wrap"><table className="staff-table">
        <thead><tr><th scope="col">School</th><th scope="col">Status</th><th scope="col">Administrator</th><th scope="col">Registered</th></tr></thead>
        <tbody>{schools.data.map((school) => <tr key={school.id}>
          <td><Link href={`/platform/schools/${school.id}`}>{school.name}</Link><br />{school.slug}</td>
          <td>{schoolStatusLabels[school.status]}</td><td>{school.initialAdministrator?.email ?? "—"}</td>
          <td>{displayDate(school.createdAt, school.timezone)}</td>
        </tr>)}</tbody>
      </table></div>}
      <nav className="staff-actions" aria-label="School queue pages">
        {page > 1 && <Link href={href(view, page - 1)}>Previous</Link>}
        <span>{schools.meta.total} schools</span>
        {page * schools.meta.pageSize < schools.meta.total && <Link href={href(view, page + 1)}>Next</Link>}
      </nav>
    </section>
  </div>;
}
