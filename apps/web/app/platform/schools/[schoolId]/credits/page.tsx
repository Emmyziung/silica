import Link from "next/link";
import { notFound } from "next/navigation";
import { all, list, PortalError, read } from "../../../../server/express";
import { requireOperator } from "../../../../server/operator-session";
import { pageNumber } from "../../../../server/session";
import type { Page } from "../../../../staff/staff-api";
import { displayDate, type OperatorSchool } from "../../../platform-data";
import { CreditGrant } from "./credit-grant";

type Term = { id: string; name: string; status: "DRAFT" | "ACTIVE" | "CLOSED"; startsOn: string; endsOn: string };
type Grant = { id: string; quantity: number; paymentReference: string; createdAt: string };
type Ledger = Page<Grant> & { meta: { balance: { purchased: number; activated: number; available: number; used: number } } };

export default async function OperatorSchoolCredits({ params, searchParams }: {
  params: Promise<{ schoolId: string }>; searchParams: Promise<{ term?: string; reference?: string; page?: string }>;
}) {
  await requireOperator();
  const { schoolId } = await params;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(schoolId)) notFound();
  const path = `schools/${schoolId}`;
  const query = await searchParams;
  const page = pageNumber(query.page);
  const reference = typeof query.reference === "string" ? query.reference.trim().slice(0, 128) : "";
  const { school, terms } = await Promise.all([read<OperatorSchool>(path, "platform"), all<Term>(`${path}/credit-terms`, "platform")])
    .then(([school, terms]) => ({ school, terms })).catch((error: unknown) => {
      if (error instanceof PortalError && error.status === 404) notFound();
      throw error;
    });
  const term = terms.find((entry) => entry.id === query.term) ?? terms.find((entry) => entry.status === "ACTIVE") ?? terms[0];
  const ledger = term ? await list<Grant>(`${path}/terms/${term.id}/credit-grants${reference ? `?${new URLSearchParams({ reference })}` : ""}`,
    page, 25, "platform") as Ledger : null;
  const href = (nextPage: number) => `/platform/${path}/credits?${new URLSearchParams({ term: term?.id ?? "", reference, page: String(nextPage) })}`;
  return <div className="staff-stack">
    <Link href={`/platform/${path}`}>← {school.name}</Link>
    <section className="staff-panel staff-stack">
      <h1>Credits for {school.name}</h1>
      {term && ledger ? <>
        <form action={`/platform/${path}/credits`} className="staff-actions">
          <label>Term<select name="term" defaultValue={term.id}>{terms.map((entry) => <option key={entry.id} value={entry.id}>
            {entry.name} · {entry.startsOn.slice(0, 10)} · {entry.status.toLowerCase()}
          </option>)}</select></label>
          <label>Grant reference<input name="reference" defaultValue={reference} maxLength={128} /></label>
          <button className="staff-button staff-button-secondary">View ledger</button>
        </form>
        <dl className="staff-actions">
          <div><dt>Granted</dt><dd>{ledger.meta.balance.purchased}</dd></div>
          <div><dt>Allocated</dt><dd>{ledger.meta.balance.activated}</dd></div>
          <div><dt>Used</dt><dd>{ledger.meta.balance.used}</dd></div>
          <div><dt>Available</dt><dd>{ledger.meta.balance.available}</dd></div>
        </dl>
        {ledger.data.length ? <div className="staff-table-wrap"><table className="staff-table">
          <thead><tr><th scope="col">Reference</th><th scope="col">Quantity</th><th scope="col">Recorded</th></tr></thead>
          <tbody>{ledger.data.map((grant) => <tr key={grant.id}><td>{grant.paymentReference}</td><td>{grant.quantity}</td>
            <td>{displayDate(grant.createdAt, school.timezone)}</td></tr>)}</tbody>
        </table></div> : <p>No grants match this term and reference.</p>}
        <nav className="staff-actions" aria-label="Grant pages">
          {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
          <span>{ledger.meta.total} grants</span>
          {page * ledger.meta.pageSize < ledger.meta.total && <Link href={href(page + 1)}>Next</Link>}
        </nav>
      </> : <p>The school needs to create an academic term before it can receive credits.</p>}
    </section>
    {term && school.status === "ACTIVE" && <section className="staff-panel staff-stack">
      <h2>Grant credits for {term.name}</h2><CreditGrant key={term.id} schoolId={schoolId} termId={term.id} />
    </section>}
  </div>;
}
