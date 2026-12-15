import Link from "next/link";
import { billingDate, formatKobo, paymentLabels, reviewLabels, type PaymentStatus } from "../../billing/billing-view";
import { list } from "../../server/express";
import { requireOperator } from "../../server/operator-session";
import { pageNumber } from "../../server/session";
import type { Page } from "../../staff/staff-api";
import { Notice } from "../../staff/staff-ui";
import { PaymentControls } from "./payment-controls";

type Payment = {
  reference: string; schoolId: string; schoolName?: string; status: PaymentStatus; amountReceived: number | null;
  receivedCurrency: string | null; paidAt: string | null; reviewReason: string | null; decision: string | null; decisionReason: string | null;
  refundStatus: string | null; refundedKobo: number | null; disputeStatus: string | null; updatedAt: string;
};
type Queue = Page<Payment> & { meta: { mode: "live" | "test"; observedCollectionsKobo: number; collectionLimitKobo: number | null } };

export default async function PlatformBilling({ searchParams }: {
  searchParams: Promise<{ reference?: string; status?: string; review?: string; schoolId?: string; page?: string; from?: string; through?: string }>;
}) {
  await requireOperator();
  const query = await searchParams;
  const reference = typeof query.reference === "string" && /^[a-zA-Z0-9.-]{1,80}$/u.test(query.reference) ? query.reference : "";
  const status = typeof query.status === "string" && query.status !== "CREDITED" && Object.hasOwn(paymentLabels, query.status) ? query.status : "";
  const schoolId = typeof query.schoolId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(query.schoolId) ? query.schoolId : "";
  const review = query.review === "true";
  const dateValue = (value?: string) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "";
    const parsed = new Date(value + "T00:00:00Z");
    return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === value ? value : "";
  };
  const from = dateValue(query.from);
  const through = dateValue(query.through);
  const page = pageNumber(query.page);
  const filters = new URLSearchParams();
  if (reference) filters.set("reference", reference);
  if (status) filters.set("status", status);
  if (schoolId) filters.set("schoolId", schoolId);
  if (review) filters.set("review", "true");
  if (from) filters.set("from", from);
  if (through) filters.set("through", through);
  const payments = await list<Payment>(`billing/payments?${filters}`, page, 25, "platform") as Queue;
  const href = (next: number) => `/platform/billing?${new URLSearchParams({ ...Object.fromEntries(filters), page: String(next) })}`;
  const { observedCollectionsKobo, collectionLimitKobo, mode } = payments.meta;
  return <div className="staff-stack">
    <Link href="/platform">← Platform operations</Link>
    <h1>Billing reconciliation</h1>
    {mode === "test" && <Notice>Paystack test mode.</Notice>}
    {mode === "live" && collectionLimitKobo !== null && <Notice>
      Silica has verified {formatKobo(observedCollectionsKobo)} in naira payments. Paystack Starter has a {formatKobo(collectionLimitKobo)} lifetime collection cap.
      {" "}<a href="https://dashboard.paystack.com/" target="_blank" rel="noreferrer">Check account totals in Paystack</a>.
    </Notice>}
    <section className="staff-panel staff-stack">
      <form action="/platform/billing" className="staff-actions">
        <label>Payment reference<input name="reference" defaultValue={reference} maxLength={80} /></label>
        <label>Status<select name="status" defaultValue={status}><option value="">All statuses</option>
          {Object.entries(paymentLabels).filter(([key]) => key !== "CREDITED")
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {schoolId && <input type="hidden" name="schoolId" value={schoolId} />}
        <label>Updated from<input type="date" name="from" defaultValue={from} /></label>
        <label>Updated through<input type="date" name="through" defaultValue={through} /></label>
        <label><input type="checkbox" name="review" value="true" defaultChecked={review} /> Needs review</label>
        <button className="staff-button staff-button-secondary">Filter payments</button>
        {schoolId && <Link href="/platform/billing">View all schools</Link>}
      </form>
      {payments.data.length === 0 ? <p>No payments match this view.</p> : <div className="staff-table-wrap"><table className="staff-table">
        <thead><tr><th scope="col">School and reference</th><th scope="col">Payment</th><th scope="col">Recorded status</th><th scope="col">Actions</th></tr></thead>
        <tbody>{payments.data.map((payment) => <tr key={payment.reference}>
          <td><Link href={`/platform/schools/${payment.schoolId}/credits`}>{payment.schoolName ?? "School credits"}</Link>
            <p>{payment.reference}</p></td>
          <td>{payment.amountReceived === null ? "Awaiting confirmation" : payment.receivedCurrency === "NGN" ?
            formatKobo(payment.amountReceived) : `${payment.receivedCurrency} ${(payment.amountReceived / 100).toFixed(2)}`}
            <p>{billingDate(payment.updatedAt)}</p></td>
          <td><strong>{paymentLabels[payment.status]}</strong>
            {payment.reviewReason && <p>{reviewLabels[payment.reviewReason] ?? "Needs review"}</p>}
            {payment.decisionReason && <p>{payment.decisionReason}</p>}
            {payment.refundStatus && <p>Refund {payment.refundStatus.toLowerCase().replaceAll("_", " ")}</p>}
            {payment.disputeStatus && <p>Dispute {payment.disputeStatus.toLowerCase()}</p>}
          </td>
          <td><PaymentControls reference={payment.reference}
            refundReview={payment.decision === "REFUND_REVIEW" && !payment.refundStatus && payment.status !== "REVERSED"}
            canHold={payment.status === "REVIEW" && Boolean(payment.paidAt) && !payment.refundStatus && !payment.disputeStatus} /></td>
        </tr>)}</tbody>
      </table></div>}
      <nav className="staff-actions" aria-label="Billing reconciliation pages">
        {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
        <span>{payments.meta.total} payment attempts</span>
        {page * payments.meta.pageSize < payments.meta.total && <Link href={href(page + 1)}>Next</Link>}
      </nav>
    </section>
  </div>;
}
