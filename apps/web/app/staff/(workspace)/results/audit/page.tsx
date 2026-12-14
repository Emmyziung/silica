import Link from "next/link";
import { notFound } from "next/navigation";
import { list } from "../../../../server/express";
import { pageData, pageNumber, staffContext } from "../../../../server/session";
import { resultHref } from "../../../result-navigation";
import { formatDate } from "../../../staff-api";
import { Notice, PageControls } from "../../../staff-ui";

const actions: Record<string, string> = {
  "academic.result_saved": "Marks saved",
  "academic.result_transferred": "Result transferred",
  "academic.result_submitted": "Marks submitted",
  "academic.result_signed_off": "Result signed off",
  "academic.result_approved": "Result approved",
  "academic.result_published": "Official version published",
  "academic.result_correction_requested": "Correction requested",
  "academic.report_sent": "Report sent for approval",
  "academic.report_approved": "Report approved",
  "academic.report_rejected": "Report returned for correction",
  "academic.report_cards_issued": "Report cards issued",
  "academic.report_cards_prepared": "Class printout prepared",
  "academic.report_card_branding_changed": "Report card branding changed",
  "academic.report_card_data_exported": "Report card data exported",
  "academic.report_card_pdf_requested": "Report card PDF requested",
  "academic.result_review_policy_changed": "Review policy changed",
  "academic.result_cutoff_changed": "Entry cutoff changed",
  "academic.credit_granted": "Credits granted",
  "academic.credit_activated": "Credit allocated",
  "academic.credit_released": "Credit released",
};
const entityTypes = ["RESULT", "ENROLLMENT", "TERM", "SCHOOL", "CREDIT_GRANT", "STUDENT", "CLASS"];
type Event = { id: string; actorUserId: string | null; occurredAt: string; action: string; entityType: string | null; entityId: string | null };
type AuditSearch = { action?: string; entityType?: string; entityId?: string; from?: string; to?: string; page?: string; term?: string };

function isoDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return undefined;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
}

export default async function ResultsAuditPage({ searchParams }: { searchParams: Promise<AuditSearch> }) {
  const { identity, school } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") notFound();
  const search = await searchParams;
  const page = pageNumber(search.page);
  const action = search.action && Object.hasOwn(actions, search.action) ? search.action : "";
  const entityType = search.entityType && entityTypes.includes(search.entityType) ? search.entityType : "";
  const entityId = search.entityId ?? "";
  const from = isoDate(search.from);
  const through = isoDate(search.to);
  const to = through ? new Date(through.getTime() + 86_400_000) : undefined;
  const invalidId = entityId.length > 0 && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(entityId);
  const invalidDate = Boolean((search.from && !from) || (search.to && !through) || (from && to && from >= to));
  const query = new URLSearchParams();
  if (action) query.set("action", action);
  if (entityType) query.set("entityType", entityType);
  if (entityId) query.set("entityId", entityId);
  if (from) query.set("from", from.toISOString());
  if (to) query.set("to", to.toISOString());
  const records = invalidId || invalidDate ? null :
    await pageData("staff", () => list<Event>("academic/audit-events?" + query, page));
  return <div className="staff-stack staff-page">
    <Link prefetch={false} className="staff-back" href={resultHref("/staff/results", search.term)}>Results</Link>
    <h1>Academic audit history</h1>
    <section className="staff-panel staff-stack" aria-label="Audit events">
      <form action="/staff/results/audit" method="get" className="staff-inline-form">
        {search.term && <input type="hidden" name="term" value={search.term} />}
        <label>Action<select name="action" defaultValue={action}>
          <option value="">All academic actions</option>
          {Object.entries(actions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Record type<select name="entityType" defaultValue={entityType}>
          <option value="">All record types</option>
          {entityTypes.map((type) => <option key={type} value={type}>{type.toLowerCase().replaceAll("_", " ")}</option>)}
        </select></label>
        <label>Record ID<input name="entityId" defaultValue={entityId} maxLength={36} /></label>
        <label>From (UTC date)<input type="date" name="from" defaultValue={search.from} /></label>
        <label>Through (UTC date)<input type="date" name="to" defaultValue={search.to} /></label>
        <button className="staff-button">Filter events</button>
      </form>
      {invalidId && <Notice kind="error">Enter a valid record ID or leave the field blank.</Notice>}
      {invalidDate && <Notice kind="error">Choose valid dates. The end date must be on or after the start date.</Notice>}
      {records && <>
        <p role="status">{records.meta.total} {records.meta.total === 1 ? "event" : "events"}</p>
        {records.data.length ? <ul className="staff-list">
          {records.data.map((event) => <li key={event.id} className="staff-list-row">
            <div><strong>{actions[event.action] ?? event.action.replace(/^academic\./u, "").replaceAll("_", " ")}</strong>
              <p>{formatDate(event.occurredAt, school.timezone)} ({school.timezone})</p>
              <p>{event.entityType?.toLowerCase().replaceAll("_", " ") ?? "Record"} {event.entityId ?? "—"}</p>
              <p>Actor {event.actorUserId ?? "System"}</p><p>Event ID {event.id}</p>
            </div>
          </li>)}
        </ul> : <Notice>No audit events on this page match the selected filters.</Notice>}
        <PageControls {...records.meta} pageHref={(number) => resultHref("/staff/results/audit", search.term, {
          page: String(number), action, entityType, entityId, from: search.from ?? "", to: search.to ?? "",
        })} />
      </>}
    </section>
  </div>;
}
