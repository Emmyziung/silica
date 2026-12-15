import Link from "next/link";
import { notFound } from "next/navigation";
import { list, PortalError, read } from "../../../server/express";
import { requireOperator } from "../../../server/operator-session";
import { pageNumber } from "../../../server/session";
import { displayDate, schoolStatusLabels, type OperatorEvent, type OperatorSchoolDetail } from "../../platform-data";
import { OperatorSchoolControls } from "./school-controls";

const filters = { "school.approved": "Approval", "school.rejected": "Rejection", "school.reopening_requested": "Reopening request",
  "school.reopened": "Reopened application", "school.suspended": "Suspension", "school.reactivated": "Reactivation",
  "academic.credit_granted": "Credit grant", "authentication.password_rejected": "Rejected sign-in" };

export default async function OperatorSchoolPage({ params, searchParams }: {
  params: Promise<{ schoolId: string }>; searchParams: Promise<{ eventType?: string; page?: string }>;
}) {
  await requireOperator();
  const { schoolId } = await params;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(schoolId)) notFound();
  const query = await searchParams;
  const page = pageNumber(query.page);
  const eventType = typeof query.eventType === "string" && Object.hasOwn(filters, query.eventType) ? query.eventType : "";
  const path = `schools/${schoolId}`;
  const { school, events } = await Promise.all([
    read<OperatorSchoolDetail>(path, "platform"),
    list<OperatorEvent>(`${path}/security-events${eventType ? `?${new URLSearchParams({ eventType })}` : ""}`, page, 25, "platform"),
  ]).then(([school, events]) => ({ school, events })).catch((error: unknown) => {
    if (error instanceof PortalError && error.status === 404) notFound();
    throw error;
  });
  const href = (nextPage: number) => `/platform/${path}?${new URLSearchParams({ eventType, page: String(nextPage) })}`;
  return <div className="staff-stack">
    <Link href="/platform">← School queue</Link>
    <section className="staff-panel staff-stack">
      <header className="staff-page-heading"><h1>{school.name}</h1><p>{schoolStatusLabels[school.status]}</p></header>
      <p>School address <strong>{school.slug}</strong></p>
      <p>Initial administrator <strong>{school.initialAdministrator?.email ?? "—"}</strong></p>
      {school.rejection && <p>Last rejection reason <strong>{school.rejection.reason}</strong></p>}
      {(school.status === "ACTIVE" || school.status === "SUSPENDED") &&
        <Link href={`/platform/${path}/credits`}>View school credits</Link>}
    </section>
    <OperatorSchoolControls key={school.status + String(school.rejection?.resolvedAt)} school={school} />
    <section className="staff-panel staff-stack">
      <h2>Security history</h2>
      <form className="staff-actions" action={`/platform/${path}`}>
        <label>Event type<select name="eventType" defaultValue={eventType}>
          <option value="">All events</option>{Object.entries(filters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary">Apply filter</button>
      </form>
      {events.data.length ? <div className="staff-table-wrap"><table className="staff-table">
        <thead><tr><th scope="col">Event</th><th scope="col">Actor</th><th scope="col">Outcome</th><th scope="col">Time</th></tr></thead>
        <tbody>{events.data.map((event) => <tr key={event.id}>
          <td>{filters[event.eventType as keyof typeof filters] ?? event.eventType.replaceAll(/[._]/gu, " ")}</td>
          <td>{event.actorUser?.email ?? "—"}</td><td>{event.outcome.toLowerCase()}</td><td>{displayDate(event.createdAt, school.timezone)}</td>
        </tr>)}</tbody>
      </table></div> : <p>No events match this view.</p>}
      <nav className="staff-actions" aria-label="Security event pages">
        {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
        <span>{events.meta.total} events</span>
        {page * events.meta.pageSize < events.meta.total && <Link href={href(page + 1)}>Next</Link>}
      </nav>
    </section>
  </div>;
}
