import { billingDate, formatKobo, type BillingOrder } from "../../../../../billing/billing-view";
import { uuid } from "../../../../../server/action-support";
import { PortalError, read } from "../../../../../server/express";

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const text = (value: string | null | undefined) => (value ?? "").replace(/[&<>"']/gu, (character) => entities[character] ?? "");
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const { orderId } = await context.params;
    const order = await read<BillingOrder>(`billing/orders/${uuid(orderId)}`);
    const query = new URL(request.url).searchParams;
    const type = query.get("type") ?? "invoice";
    const refund = order.payments.find((payment) => payment.reference === query.get("reference") &&
      payment.refundStatus === "PROCESSED" && payment.refundedKobo !== null && payment.refundReportedAt);
    if ((type === "receipt" && !order.receipt) || (type === "refund" && !refund) ||
      !["invoice", "receipt", "refund"].includes(type)) {
      return new Response("Document unavailable.", { status: 404, headers });
    }
    const title = type === "receipt" ? "Receipt" : type === "refund" ? "Refund note" : "Invoice";
    const date = type === "receipt" ? order.receipt?.paidAt : type === "refund" ? refund?.refundReportedAt : order.createdAt;
    const reference = type === "receipt" ? order.receipt?.reference : type === "refund" ? refund?.reference : null;
    const refundAmount = type === "refund" ? refund?.refundedKobo : null;
    const number = `${type.toUpperCase()}-${order.id}`;
    const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title} | Silica</title><style>
body{max-width:44rem;margin:3rem auto;padding:0 1.25rem;color:#182222;font:16px/1.5 system-ui,sans-serif}
h1{margin-bottom:0} p{margin:.2rem 0} address{font-style:normal;white-space:pre-line}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.4rem 1.5rem;margin:1.5rem 0}dd{margin:0;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;margin:1.5rem 0}th,td{padding:.7rem;border-bottom:1px solid #ccc;text-align:left}
@media print{body{margin:0;max-width:none;padding:0}} @page{margin:18mm;size:A4}
</style></head><body><main>
<h1>${title}</h1>
${order.mode === "test" ? "<p>Paystack test mode</p>" : ""}
<dl><dt>Document</dt><dd>${text(number)}</dd><dt>Date</dt><dd>${date ? billingDate(date) : ""}</dd>
<dt>Seller</dt><dd><strong>${text(order.sellerName)}</strong><address>${text(order.sellerAddress)}</address></dd>
${order.sellerTaxId ? `<dt>Seller tax ID</dt><dd>${text(order.sellerTaxId)}</dd>` : ""}
<dt>School</dt><dd>${text(order.schoolName)}</dd>
${reference ? `<dt>Payment reference</dt><dd>${text(reference)}</dd>` : ""}</dl>
<table><thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Unit price</th><th scope="col">Total</th></tr></thead>
<tbody><tr><td>School result credits</td><td>${order.quantity}</td><td>${formatKobo(order.unitPriceKobo)}</td><td>${formatKobo(order.totalKobo)}</td></tr></tbody></table>
<dl><dt>Subtotal</dt><dd>${formatKobo(order.totalKobo - order.taxKobo)}</dd>
<dt>Tax (${order.taxRateBps / 100}%)</dt><dd>${formatKobo(order.taxKobo)}</dd>
<dt>${type === "receipt" ? "Amount paid" : "Invoice total"}</dt><dd><strong>${formatKobo(order.totalKobo)}</strong></dd>
${typeof refundAmount === "number" ? `<dt>Amount refunded</dt><dd><strong>${formatKobo(refundAmount)}</strong></dd>` : ""}</dl>
</main></body></html>`;
    return new Response(body, { headers: { ...headers, ...(query.get("download") === "1" ?
      { "Content-Disposition": `attachment; filename="${number.toLowerCase()}.html"` } : {}) } });
  } catch (error) {
    if (error instanceof PortalError) return new Response("Document unavailable.", { status: error.status, headers });
    throw error;
  }
}
