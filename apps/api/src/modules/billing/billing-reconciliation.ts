import type { BillingAttempt, BillingOrder, Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { lockSchoolStatus } from "../../infrastructure/database/school-auth-lock.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError } from "../../shared/errors/http-errors.js";
import { AcademicCreditRepository } from "../academic/credits/academic-credit.repository.js";
import { pageWindow, type AcademicPage } from "../academic/academic.schema.js";
import { accountSessionRepository } from "../auth/credentials/account-session.repository.js";
import { assertRecentAuthentication } from "../auth/mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import type { BillingConfiguration } from "./billing-config.js";
import { billingAudit, lockBillingOrder, setBillingSchool } from "./billing-orders.js";
import { billingCreditGrantPrefix } from "./billing-references.js";
import type { BillingMode, VerifiedCharge } from "./paystack.js";

const minute = 60_000;
const day = 24 * 60 * minute;

function review(db: Prisma.TransactionClient, attempt: BillingAttempt, reason: string,
  capture: Prisma.BillingAttemptUpdateInput = {}, nextCheckAt: Date | null = null) {
  return db.billingAttempt.update({ where: { reference: attempt.reference },
    data: { ...capture, checkoutUrl: null, status: "REVIEW", reviewReason: reason, nextCheckAt } });
}

async function deliverPaidOrder(db: Prisma.TransactionClient, order: BillingOrder, attempt: BillingAttempt,
  paidAt: Date, actor?: AuthenticatedRequestContext, requestId?: string) {
  const reference = billingCreditGrantPrefix + order.id;
  const credits = new AcademicCreditRepository(db, order.schoolId);
  await credits.lockBudget();
  await credits.recordGrant({ paymentReference: reference, quantity: order.quantity });
  await db.billingOrder.update({
    where: { id: order.id }, data: { creditedAt: new Date(), creditedReference: attempt.reference },
  });
  await db.billingAttempt.update({ where: { reference: attempt.reference }, data: {
    amountReceived: order.totalKobo, receivedCurrency: order.currency, paidAt, status: "SUCCEEDED",
    reviewReason: null, checkoutUrl: null, nextCheckAt: null,
  } });
  await billingAudit(db, order, "billing.credit_fulfilled", { reference: attempt.reference, quantity: order.quantity }, actor, requestId);
}

async function reconcileUnpaid(db: Prisma.TransactionClient, order: BillingOrder, attempt: BillingAttempt, charge: VerifiedCharge | null,
  actor?: AuthenticatedRequestContext, requestId?: string) {
  if (charge?.status === "reversed") {
    await db.billingAttempt.update({ where: { reference: attempt.reference }, data: {
      status: "REVERSED", checkoutUrl: null, nextCheckAt: null, reviewReason: "PROVIDER_REVERSAL",
    } });
    await billingAudit(db, order, "billing.payment_reversed", { reference: attempt.reference }, actor, requestId);
    return;
  }

  if (attempt.paidAt || attempt.status === "SUCCEEDED") return;
  const now = Date.now();
  const age = now - +attempt.createdAt;
  const missing = charge === null && attempt.status === "INITIALIZING" && age >= 3 * minute;
  if (attempt.status === "FAILED" && (charge === null || charge.status === "abandoned" || charge.status === "failed")) return;
  if (missing || charge?.status === "failed" || (charge?.status === "abandoned" && age >= 30 * minute)) {
    await db.billingAttempt.update({ where: { reference: attempt.reference }, data: {
      status: "FAILED", checkoutUrl: null, nextCheckAt: null, reviewReason: null,
    } });
    return;
  }
  if (age > 3 * day) {
    await review(db, attempt, "PAYMENT_UNCONFIRMED");
    return;
  }
  const delay = age < 10 * minute ? minute : age < 60 * minute ? 5 * minute : 60 * minute;
  await db.billingAttempt.update({ where: { reference: attempt.reference },
    data: { ...(attempt.status === "FAILED" ? { status: "PENDING" } : {}), nextCheckAt: new Date(now + delay) } });
}

export async function reconcileBillingAttempt(config: BillingConfiguration, reference: string,
  actor?: AuthenticatedRequestContext, requestId?: string) {
  const route = await managementDatabase.billingAttempt.findUnique({ where: { reference, mode: config.provider.mode },
    select: { orderId: true, schoolId: true } });
  if (!route) throw new NotFoundError();
  let charge: VerifiedCharge | null;
  try {
    charge = await config.provider.verify(reference);
  } catch {
    throw new ServiceUnavailableError({ message: "Paystack could not confirm this payment yet. Check again shortly." });
  }
  const { schoolId, orderId } = route;
  await managementDatabase.$transaction(async (db) => {
    const active = await lockSchoolStatus(db, schoolId) === "ACTIVE";
    await setBillingSchool(db, schoolId);
    const order = await lockBillingOrder(db, schoolId, orderId);
    const attempt = await db.billingAttempt.findUniqueOrThrow({ where: { reference, orderId, schoolId } });
    if (attempt.status === "REVERSED") return;
    if (charge && (charge.reference !== reference || charge.domain !== order.mode)) {
      if (!attempt.paidAt) await review(db, attempt, "PAYMENT_IDENTITY_MISMATCH");
      return;
    }
    if (charge?.status !== "success") return reconcileUnpaid(db, order, attempt, charge, actor, requestId);
    if (order.creditedReference === reference) return;

    const paidAt = charge.paid_at ? new Date(charge.paid_at) : null;
    const capture = { amountReceived: charge.amount <= 2_147_483_647 ? charge.amount : null, receivedCurrency: charge.currency, paidAt };
    if (attempt.decision === "REFUND_REVIEW" || attempt.refundStatus || attempt.disputeStatus) {
      await review(db, attempt, attempt.reviewReason ?? "PROVIDER_REVIEW", capture);
      return;
    }
    if (!paidAt || charge.amount !== order.totalKobo || charge.currency !== order.currency) {
      await review(db, attempt, "PAYMENT_AMOUNT_MISMATCH", capture);
      return;
    }
    if (order.creditedReference) {
      await review(db, attempt, "DUPLICATE_PAYMENT", capture);
      if (attempt.reviewReason !== "DUPLICATE_PAYMENT") {
        await billingAudit(db, order, "billing.duplicate_payment", { reference }, actor, requestId);
      }
      return;
    }
    if (!active) {
      await review(db, attempt, "SCHOOL_UNAVAILABLE", capture, new Date(Date.now() + 10 * minute));
      return;
    }
    await deliverPaidOrder(db, order, attempt, paidAt, actor, requestId);
  });
  return { orderId, providerStatus: charge?.status ?? null };
}

export async function recheckSchoolOrder(config: BillingConfiguration, order: BillingOrder, onlyFailed = false) {
  const attempts = await managementDatabase.billingAttempt.findMany({
    where: { orderId: order.id, schoolId: order.schoolId, mode: order.mode }, orderBy: { number: "desc" },
    select: { reference: true, status: true }, take: 1,
  });
  const latest = attempts[0];
  if (latest && (onlyFailed ? latest.status === "FAILED" : latest.status !== "SUCCEEDED" && latest.status !== "REVERSED")) {
    await reconcileBillingAttempt(config, latest.reference);
  }
}

export function operatorBillingQueue(mode: BillingMode, page: AcademicPage, filter: {
  reference?: string; schoolId?: string; status?: BillingAttempt["status"]; review?: boolean;
  updatedFrom?: Date; updatedBefore?: Date;
}) {
  return managementDatabase.$transaction(async (db) => {
    const { review: onlyReview, updatedFrom, updatedBefore, ...fields } = filter;
    const where: Prisma.BillingAttemptWhereInput = { mode, ...fields,
      updatedAt: { ...(updatedFrom ? { gte: updatedFrom } : {}), ...(updatedBefore ? { lt: updatedBefore } : {}) },
      ...(onlyReview ? {
      OR: [{ status: "REVIEW" }, { reviewReason: { not: null } }, { disputeStatus: "OPEN" }, { refundStatus: "NEEDS_ATTENTION" }],
    } : {}) };
    const payments = await db.billingAttempt.findMany({ where, ...pageWindow(page),
      orderBy: [{ updatedAt: "desc" }, { reference: "asc" }], select: {
        reference: true, orderId: true, schoolId: true, mode: true, status: true, amountReceived: true, receivedCurrency: true,
        paidAt: true, reviewReason: true, decision: true, decisionReason: true, refundStatus: true, refundedKobo: true,
        disputeStatus: true, createdAt: true, updatedAt: true,
      } });
    const schools = await db.school.findMany({ where: { id: { in: payments.map(({ schoolId }) => schoolId) } },
      select: { id: true, name: true } });
    const names = new Map(schools.map(({ id, name }) => [id, name]));
    const captured = await db.$queryRaw<{ total: bigint }[]>`
      SELECT COALESCE(SUM(amount_received), 0) AS total
      FROM public.billing_attempts WHERE mode = ${mode} AND received_currency = 'NGN' AND paid_at IS NOT NULL`;
    return { records: payments.map((payment) => ({ ...payment, schoolName: names.get(payment.schoolId) })),
      total: await db.billingAttempt.count({ where }), observedCollectionsKobo: Number(captured[0]?.total ?? 0n) };
  }, { isolationLevel: "RepeatableRead" });
}

export async function requireBillingOperator(actor: AuthenticatedRequestContext) {
  if (actor.role !== "PLATFORM_ADMIN" || actor.schoolId !== null) throw new ForbiddenError();
  await accountSessionRepository.withActiveAccount(actor, async ({ context, checkedAt }) => {
    assertRecentAuthentication(context, checkedAt);
    if (context.mfaMethod !== "PASSKEY") throw new ForbiddenError({ message: "Verify a passkey before reconciling a payment." });
  });
}

export async function recordRefundReview(actor: AuthenticatedRequestContext, mode: BillingMode, reference: string,
  decision: "REFUND_REVIEW" | "RESUME_RECOVERY", reason: string, requestId?: string) {
  if (actor.role !== "PLATFORM_ADMIN" || actor.schoolId !== null) throw new ForbiddenError();
  await accountSessionRepository.withActiveAccount(actor, async ({ context, checkedAt }, db) => {
    assertRecentAuthentication(context, checkedAt);
    if (context.mfaMethod !== "PASSKEY") throw new ForbiddenError({ message: "Verify a passkey before changing payment recovery." });
    const route = await db.billingAttempt.findUnique({ where: { reference, mode }, select: { schoolId: true, orderId: true } });
    if (!route) throw new NotFoundError();
    await setBillingSchool(db, route.schoolId);
    const order = await lockBillingOrder(db, route.schoolId, route.orderId);
    const attempt = await db.billingAttempt.findUniqueOrThrow({ where: { reference } });
    if (!attempt.paidAt || order.creditedReference === reference || attempt.status === "REVERSED" || attempt.refundStatus) {
      throw new ConflictError({ message: "Only an undelivered, verified payment can be held for refund review." });
    }
    if (decision === "RESUME_RECOVERY" && attempt.decision !== "REFUND_REVIEW") {
      throw new ConflictError({ message: "This payment is already available for recovery." });
    }
    await db.billingAttempt.update({ where: { reference }, data: {
      decision: decision === "REFUND_REVIEW" ? decision : null, decisionReason: reason,
      nextCheckAt: decision === "REFUND_REVIEW" ? null : new Date(),
    } });
    await billingAudit(db, order, "billing.recovery_decision", { reference, decision, reason }, actor, requestId);
  });
}
