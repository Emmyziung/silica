import Link from "next/link";
import { notFound } from "next/navigation";
import { billingDate, formatKobo, paymentLabels, reviewLabels, type BillingOrder } from "../../../../billing/billing-view";
import { checkCreditPayment } from "../../../../server/billing-actions";
import { read } from "../../../../server/express";
import { pageData, requireIdentity } from "../../../../server/session";
import { ActionButton } from "../../../action-button";
import { Notice } from "../../../staff-ui";
import { BillingCheckout } from "../billing-checkout";

export default async function BillingOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  if ((await requireIdentity("staff")).role !== "SCHOOL_ADMIN") notFound();
  const { orderId } = await params;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(orderId)) notFound();
  const order = await pageData("staff", () => read<BillingOrder>(`billing/orders/${orderId}`));
  const base = `/staff/billing/${orderId}/document`;
  return <div className="staff-page staff-stack">
    <Link href="/staff/billing">← Billing</Link>
    <section className="staff-panel staff-stack">
      <h1>Credit purchase</h1>
      <dl className="staff-metrics">
        <div><dt>Credits</dt><dd>{order.quantity}</dd></div><div><dt>Total</dt><dd>{formatKobo(order.totalKobo)}</dd></div>
        <div><dt>Status</dt><dd>{paymentLabels[order.status]}</dd></div>
      </dl>
      {order.mode === "test" && <Notice>Paystack test payment.</Notice>}
      {order.creditedAt && <Notice kind="success">{order.quantity} credits added to your school balance. <Link href="/staff/credits">Allocate credits</Link>.</Notice>}
      {!order.creditedAt && order.receipt && <Notice>Paystack confirmed your payment. The credits are still being reconciled.</Notice>}
      {!order.creditedAt && <div className="staff-actions">
        {order.checkoutAvailable && <BillingCheckout orderId={orderId} />}
        {order.payments.length > 0 && <ActionButton invoke={checkCreditPayment.bind(null, orderId)}
          className="staff-button staff-button-secondary" label="Check payment" pendingLabel="Checking…" />}
      </div>}
      <nav className="staff-actions" aria-label="Purchase documents">
        <a href={`${base}?type=invoice`} target="_blank" rel="noreferrer">View invoice</a>
        <a href={`${base}?type=invoice&download=1`}>Download invoice</a>
        {order.receipt && <>
          <a href={`${base}?type=receipt`} target="_blank" rel="noreferrer">View receipt</a>
          <a href={`${base}?type=receipt&download=1`}>Download receipt</a>
        </>}
      </nav>
    </section>
    {order.payments.length > 0 && <section className="staff-panel staff-stack">
      <h2>Payment activity</h2>
      <ul className="staff-list">{order.payments.map((payment) => <li key={payment.reference} className="staff-list-row">
        <div><strong>{paymentLabels[payment.status]}</strong><p>{payment.reference}{payment.paidAt && ` · ${billingDate(payment.paidAt)}`}</p>
          {payment.reviewReason && <p>{reviewLabels[payment.reviewReason] ?? "Payment needs operator review."}</p>}
          {payment.disputeStatus && <p>Paystack dispute {payment.disputeStatus.toLowerCase()}.</p>}
          {payment.refundStatus && <p>Refund {payment.refundStatus.toLowerCase().replaceAll("_", " ")}.
            {payment.refundedKobo !== null && ` ${formatKobo(payment.refundedKobo)}`}</p>}
          {payment.refundStatus === "PROCESSED" && payment.refundedKobo !== null &&
            <a href={`${base}?${new URLSearchParams({ type: "refund", reference: payment.reference, download: "1" })}`}>Download refund note</a>}
        </div>
      </li>)}</ul>
    </section>}
  </div>;
}
