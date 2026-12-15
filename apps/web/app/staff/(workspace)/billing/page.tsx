import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { billingDate, formatKobo, paymentLabels, type BillingOrder, type BillingSettings } from "../../../billing/billing-view";
import { list, read } from "../../../server/express";
import { pageData, pageNumber, requireIdentity } from "../../../server/session";
import { Notice } from "../../staff-ui";
import { BillingCheckout } from "./billing-checkout";

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  if ((await requireIdentity("staff")).role !== "SCHOOL_ADMIN") notFound();
  const page = pageNumber((await searchParams).page);
  const [settings, balance, orders] = await pageData("staff", () => Promise.all([
    read<BillingSettings>("billing/settings"),
    read<{ available: number }>("academic/credits"),
    list<BillingOrder>("billing/orders", page, 25),
  ]));
  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Billing</h1><p>{balance.available} school credits available</p></div>
      <Link href="/staff/credits">Manage credits</Link>
    </header>
    {settings.mode === "test" && settings.checkoutEnabled && <Notice>Paystack test mode. Payments here use simulated money.</Notice>}
    <section className="staff-panel staff-stack">
      <h2>Buy credits</h2>
      {settings.checkoutEnabled ?
        <BillingCheckout purchase={{ intentId: randomUUID(), unitPriceKobo: settings.unitPriceKobo, maximumQuantity: settings.maximumQuantity }} /> :
        <Notice>New purchases are unavailable. Contact the platform operator for credits.</Notice>}
    </section>
    <section className="staff-panel staff-stack">
      <h2>Billing history</h2>
      {orders.data.length ? <div className="staff-table-wrap"><table className="staff-table">
        <thead><tr><th scope="col">Date</th><th scope="col">Credits</th><th scope="col">Total</th><th scope="col">Status</th></tr></thead>
        <tbody>{orders.data.map((order) => <tr key={order.id}>
          <td><Link href={`/staff/billing/${order.id}`}>{billingDate(order.createdAt)}</Link></td>
          <td>{order.quantity}</td><td>{formatKobo(order.totalKobo)}</td><td>{paymentLabels[order.status]}</td>
        </tr>)}</tbody>
      </table></div> : <p>No credit purchases on this page.</p>}
      <nav className="staff-actions" aria-label="Billing history pages">
        {page > 1 && <Link href={`/staff/billing?page=${page - 1}`}>Previous</Link>}
        {page * orders.meta.pageSize < orders.meta.total && <Link href={`/staff/billing?page=${page + 1}`}>Next</Link>}
      </nav>
    </section>
  </div>;
}
