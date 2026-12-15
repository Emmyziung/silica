import { randomUUID } from "node:crypto";

import type { BillingAttempt, BillingOrder, Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { lockSchoolStatus } from "../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError } from "../../shared/errors/http-errors.js";
import { pageWindow, type AcademicPage } from "../academic/academic.schema.js";
import { accountSessionRepository } from "../auth/credentials/account-session.repository.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import type { TenantContext } from "../schools/school.types.js";
import { creditPriceKobo, starterCollectionLimitKobo, type BillingConfiguration } from "./billing-config.js";
import { billingReferencePrefix } from "./billing-references.js";
import type { BillingMode } from "./paystack.js";

export const maxPurchaseCredits = 10_000;
export const starterPurchaseCredits = Math.floor(starterCollectionLimitKobo / creditPriceKobo);

export function setBillingSchool(db: Prisma.TransactionClient, schoolId: string) {
  return db.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
}

export async function lockBillingOrder(db: Prisma.TransactionClient, schoolId: string, orderId: string) {
  await db.$queryRaw`SELECT id FROM public.billing_orders
    WHERE school_id = ${schoolId}::uuid AND id = ${orderId}::uuid FOR UPDATE`;
  const order = await db.billingOrder.findUnique({ where: { id: orderId, schoolId } });
  if (!order) throw new NotFoundError();
  return order;
}

export function billingAudit(db: Prisma.TransactionClient, order: Pick<BillingOrder, "schoolId" | "id">,
  eventType: string, details: Prisma.InputJsonObject, actor?: AuthenticatedRequestContext, requestId?: string) {
  return db.securityEvent.create({
    data: {
      schoolId: order.schoolId, actorUserId: actor?.userId ?? null, sessionId: actor?.sessionId ?? null,
      requestId: requestId ?? null, eventType, outcome: "SUCCESS", metadata: { orderId: order.id, ...details },
    }, select: { id: true },
  });
}

export function readSchoolOrder(schoolId: string, id: string, mode: BillingMode) {
  return withTenantTransaction(schoolId, async (db) => {
    const order = await db.billingOrder.findUnique({ where: { id, schoolId, mode } });
    if (!order) throw new NotFoundError();
    return order;
  });
}

function schoolOrderView(order: BillingOrder, payments: BillingAttempt[]) {
  const latest = payments[0];
  const paid = payments.find((payment) => payment.reference === order.creditedReference) ??
    payments.find(({ paidAt, amountReceived, receivedCurrency }) => paidAt &&
      amountReceived === order.totalKobo && receivedCurrency === order.currency);
  return {
    id: order.id, mode: order.mode, schoolName: order.schoolName, sellerName: order.sellerName,
    sellerAddress: order.sellerAddress, sellerTaxId: order.sellerTaxId,
    quantity: order.quantity, currency: order.currency, unitPriceKobo: order.unitPriceKobo, totalKobo: order.totalKobo,
    taxKobo: order.taxKobo, taxRateBps: order.taxRateBps, createdAt: order.createdAt, creditedAt: order.creditedAt,
    status: order.creditedAt ? "CREDITED" : latest?.status ?? "INITIALIZING",
    checkoutAvailable: !order.creditedAt && (!latest || (latest.status === "PENDING" && latest.checkoutUrl !== null) ||
      (latest.status === "FAILED" && latest.paidAt === null && latest.refundStatus === null && latest.disputeStatus === null)),
    payments: payments.map(({ reference, status, paidAt, refundStatus, refundReportedAt, refundedKobo, disputeStatus, decision, reviewReason }) =>
      ({ reference, status, paidAt, refundStatus, refundReportedAt, refundedKobo, disputeStatus, decision, reviewReason })),
    receipt: paid ? { reference: paid.reference, paidAt: paid.paidAt } : null,
  };
}

export async function schoolOrder(schoolId: string, id: string, mode: BillingMode) {
  const order = await readSchoolOrder(schoolId, id, mode);
  const payments = await managementDatabase.billingAttempt.findMany({ where: { schoolId, mode, orderId: id }, orderBy: { number: "desc" } });
  return schoolOrderView(order, payments);
}

export async function listSchoolOrders(schoolId: string, mode: BillingMode, page: AcademicPage) {
  const where = { schoolId, mode };
  const { orders, total } = await withTenantTransaction(schoolId, async (db) => {
    const orders = await db.billingOrder.findMany({ where, ...pageWindow(page), orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return { orders, total: await db.billingOrder.count({ where }) };
  }, "RepeatableRead");
  const attempts = await managementDatabase.billingAttempt.findMany({
    where: { schoolId, mode, orderId: { in: orders.map(({ id }) => id) } }, orderBy: { number: "desc" },
  });
  return { records: orders.map((order) => schoolOrderView(order, attempts.filter(({ orderId }) => orderId === order.id))), total };
}

export async function createBillingOrder(actor: AuthenticatedRequestContext, school: TenantContext,
  input: { intentId: string; quantity: number }, config: BillingConfiguration, origin: string) {
  if (actor.role !== "SCHOOL_ADMIN" || actor.schoolId !== school.id) throw new ForbiddenError();
  if (config.checkoutPaused) throw new ServiceUnavailableError({ message: "New credit purchases are temporarily paused." });
  const mode = config.provider.mode;
  const maximum = config.starterAccount ? starterPurchaseCredits : maxPurchaseCredits;
  if (input.quantity > maximum) throw new ConflictError({ message: `Choose up to ${maximum} credits per purchase.` });
  const { email, order } = await accountSessionRepository.withActiveAccount(actor, async ({ email }, db) => {
    await db.$executeRaw`INSERT INTO public.billing_environment (mode) VALUES (${mode}) ON CONFLICT (singleton) DO NOTHING`;
    const environment = await db.billingEnvironment.findUnique({ where: { singleton: true }, select: { mode: true } });
    if (environment?.mode !== mode) throw new ConflictError({ message: "This database belongs to a different payment environment." });
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
      'silica:purchase:' || ${school.id} || ':' || ${input.intentId}, 0))`;
    const existing = await db.billingOrder.findUnique({
      where: { schoolId_intentId_mode: { schoolId: school.id, intentId: input.intentId, mode } },
    });
    if (existing) {
      if (existing.quantity !== input.quantity) throw new ConflictError({ message: "This purchase already has a different quantity." });
      return { order: existing, email };
    }
    const totalKobo = creditPriceKobo * input.quantity;
    const taxKobo = Math.round(totalKobo * config.taxRateBps / (10_000 + config.taxRateBps));
    const [created] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO public.billing_orders (school_id, intent_id, mode, school_name, seller_name, seller_address, seller_tax_id,
        quantity, unit_price_kobo, total_kobo, tax_kobo, tax_rate_bps)
      VALUES (${school.id}::uuid, ${input.intentId}::uuid, ${mode}, ${school.name}, ${config.sellerName}, ${config.sellerAddress},
        ${config.sellerTaxId}, ${input.quantity}, ${creditPriceKobo}, ${totalKobo}, ${taxKobo}, ${config.taxRateBps})
      RETURNING id`;
    if (!created) throw new Error("The billing order could not be recorded.");
    return { order: await db.billingOrder.findUniqueOrThrow({ where: { id: created.id } }), email };
  });
  return initializeCheckout(order, email, origin, config, false);
}

export async function continueBillingOrder(actor: AuthenticatedRequestContext, orderId: string, origin: string,
  config: BillingConfiguration) {
  if (actor.role !== "SCHOOL_ADMIN" || actor.schoolId === null) throw new ForbiddenError();
  const schoolId = actor.schoolId;
  const { email, order } = await accountSessionRepository.withActiveAccount(actor, async ({ email }, db) => {
    const order = await db.billingOrder.findUnique({ where: { id: orderId, schoolId, mode: config.provider.mode } });
    if (!order) throw new NotFoundError();
    return { email, order };
  });
  return initializeCheckout(order, email, origin, config, true);
}

const canRetry = (attempt: BillingAttempt) => attempt.status === "FAILED" && !attempt.paidAt &&
  !attempt.refundStatus && !attempt.disputeStatus;

async function initializeCheckout(order: BillingOrder, email: string, origin: string, config: BillingConfiguration, retry: boolean) {
  const { schoolId, id: orderId } = order;
  const attempt = await managementDatabase.$transaction(async (db) => {
    if (await lockSchoolStatus(db, schoolId) !== "ACTIVE") throw new NotFoundError();
    await setBillingSchool(db, schoolId);
    const current = await lockBillingOrder(db, schoolId, orderId);
    if (current.creditedAt) return { start: false, url: null };
    const latest = await db.billingAttempt.findFirst({ where: { orderId }, orderBy: { number: "desc" } });
    if (latest && !(retry && canRetry(latest))) {
      return { start: false, url: latest.status === "PENDING" ? latest.checkoutUrl : null };
    }
    if (config.checkoutPaused) throw new ServiceUnavailableError({ message: "New credit purchases are temporarily paused." });
    const reference = billingReferencePrefix + randomUUID();
    await db.billingAttempt.create({ data: {
      schoolId, orderId, reference, mode: order.mode, number: (latest?.number ?? 0) + 1,
      nextCheckAt: new Date(Date.now() + 60_000),
    } });
    return { start: true, reference };
  });
  if (!attempt.start || !attempt.reference) return { orderId, checkoutUrl: attempt.url ?? null };

  let url: string;
  try {
    url = await config.provider.initialize({
      email, amount: order.totalKobo, reference: attempt.reference,
      callbackUrl: new URL(`/staff/billing/${orderId}`, origin).href,
    });
  } catch {
    // The initialized reference remains scheduled for server-side verification.
    return { orderId, checkoutUrl: null };
  }
  const initialized = await managementDatabase.billingAttempt.updateMany({
    where: { reference: attempt.reference, status: "INITIALIZING" },
    data: { status: "PENDING", checkoutUrl: url, nextCheckAt: new Date(Date.now() + 60_000) },
  });
  return { orderId, checkoutUrl: initialized.count ? url : null };
}
