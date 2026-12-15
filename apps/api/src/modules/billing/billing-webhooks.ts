import { createHash } from "node:crypto";
import { Router, raw } from "express";
import { z } from "zod";

import type { BillingWebhookEvent } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { BadRequestError, ServiceUnavailableError, UnauthorizedError } from "../../shared/errors/http-errors.js";
import { auditBoundaryDenial, type BoundaryAuditor } from "../auth/security-audit/boundary-audit.js";
import type { BillingConfiguration } from "./billing-config.js";
import { billingAudit, lockBillingOrder, setBillingSchool } from "./billing-orders.js";
import { billingReferencePrefix } from "./billing-references.js";
import { reconcileBillingAttempt } from "./billing-reconciliation.js";
import { verifyPaystackSignature } from "./paystack.js";

const billingEventKinds = [
  "charge.success", "charge.dispute.create", "charge.dispute.remind", "charge.dispute.resolve",
  "refund.pending", "refund.processing", "refund.needs_attention", "refund.needs-attention", "refund.processed", "refund.failed",
] as const;
const supportedEvent = z.enum(billingEventKinds);
const eventEnvelope = z.object({ event: z.string(), data: z.unknown() });
const eventData = z.object({
  reference: z.string().optional(),
  transaction_reference: z.string().nullish(),
  transaction: z.object({ reference: z.string().optional() }).nullish(),
  amount: z.number().int().nonnegative().max(2_147_483_647).nullish(),
  updated_at: z.string().nullish(),
  created_at: z.string().nullish(),
  refunded_at: z.string().nullish(),
  updatedAt: z.string().nullish(),
  createdAt: z.string().nullish(),
});

export function createPaystackWebhookRouter(config: BillingConfiguration | null, audit: BoundaryAuditor) {
  const router = Router();
  if (!config) return router;
  router.post("/paystack", raw({ type: "application/json", limit: "100kb", inflate: false }), async (request, response) => {
    if (!Buffer.isBuffer(request.body)) throw new BadRequestError();
    const modern = request.get("paystack-signature");
    const legacy = request.get("x-paystack-signature");
    const headers = { ...(modern === undefined ? {} : { modern }), ...(legacy === undefined ? {} : { legacy }) };
    const body: Buffer = request.body;
    if (!verifyPaystackSignature(body, headers, config)) {
      await auditBoundaryDenial(audit, request, "paystack_signature_rejected");
      throw new UnauthorizedError({ message: "The payment notification could not be authenticated." });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body.toString("utf8"));
    } catch {
      throw new BadRequestError();
    }
    const envelope = eventEnvelope.parse(payload);
    const kind = supportedEvent.safeParse(envelope.event);
    if (!kind.success) {
      response.sendStatus(200);
      return;
    }
    const data = eventData.parse(envelope.data);
    const reference = kind.data === "charge.success" ? data.reference : data.transaction_reference ?? data.transaction?.reference;
    if (reference?.startsWith(billingReferencePrefix) && reference.length <= 80 &&
      await managementDatabase.billingAttempt.findUnique({ where: { reference, mode: config.provider.mode }, select: { reference: true } })) {
      const id = createHash("sha256").update(config.provider.mode + ":").update(body).digest("hex");
      const time = Date.parse(data.refunded_at ?? data.updated_at ?? data.updatedAt ?? data.created_at ?? data.createdAt ?? "");
      await managementDatabase.billingWebhookEvent.createMany({ skipDuplicates: true, data: {
        id, reference, kind: kind.data, amount: kind.data.startsWith("refund.") ? data.amount ?? null : null,
        occurredAt: Number.isFinite(time) ? new Date(time) : new Date(),
      } });
    }
    response.sendStatus(200);
  });
  return router;
}

const refundStatuses: Record<string, string> = {
  "refund.pending": "PENDING",
  "refund.processing": "PROCESSING",
  "refund.needs_attention": "NEEDS_ATTENTION",
  "refund.needs-attention": "NEEDS_ATTENTION",
  "refund.processed": "PROCESSED",
  "refund.failed": "FAILED",
};

async function recordProviderEvent(event: BillingWebhookEvent) {
  await managementDatabase.$transaction(async (db) => {
    const { schoolId, orderId } = await db.billingAttempt.findUniqueOrThrow({
      where: { reference: event.reference }, select: { schoolId: true, orderId: true },
    });
    await setBillingSchool(db, schoolId);
    const order = await lockBillingOrder(db, schoolId, orderId);
    const attempt = await db.billingAttempt.findUniqueOrThrow({ where: { reference: event.reference } });
    const isDispute = event.kind.startsWith("charge.dispute.");
    if (isDispute) {
      const disputeStatus = event.kind === "charge.dispute.resolve" ? "RESOLVED" : "OPEN";
      if (attempt.disputeStatus !== "RESOLVED" && attempt.disputeStatus !== disputeStatus) {
        await db.billingAttempt.update({ where: { reference: event.reference }, data: { disputeStatus, reviewReason: "PROVIDER_DISPUTE" } });
        await billingAudit(db, order, "billing.dispute_observed", { reference: event.reference, disputeStatus });
      }
    } else {
      const refundStatus = refundStatuses[event.kind];
      if (refundStatus && (!attempt.refundReportedAt || +event.occurredAt >= +attempt.refundReportedAt) &&
         (attempt.refundStatus !== "PROCESSED" || refundStatus === "PROCESSED")) {
        await db.billingAttempt.update({ where: { reference: event.reference }, data: {
          refundStatus, refundReportedAt: event.occurredAt, reviewReason: "PROVIDER_REFUND",
          ...(refundStatus === "PROCESSED" ? { refundedKobo: event.amount, nextCheckAt: null } : {}),
        } });
        await billingAudit(db, order, "billing.refund_observed", { reference: event.reference, refundStatus });
      }
    }
    await db.billingWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
  });
}

export async function processBillingWork(config: BillingConfiguration) {
  const event = await managementDatabase.$transaction(async (db) => {
    const [queued] = await db.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM public.billing_webhook_events e
      JOIN public.billing_attempts a ON a.reference = e.reference
      WHERE a.mode = ${config.provider.mode} AND e.processed_at IS NULL AND e.next_run_at <= CURRENT_TIMESTAMP
      ORDER BY e.next_run_at, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED`;
    if (!queued) return null;
    return db.billingWebhookEvent.update({ where: { id: queued.id },
      data: { nextRunAt: new Date(Date.now() + 60_000), attempts: { increment: 1 } } });
  });
  if (event) {
    try {
      if (event.kind === "charge.success") {
        const { providerStatus } = await reconcileBillingAttempt(config, event.reference);
        if (providerStatus !== "success" && providerStatus !== "reversed") {
          throw new ServiceUnavailableError();
        }
        await managementDatabase.billingWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      } else {
        await recordProviderEvent(event);
      }
    } catch {
      const nextRunAt = new Date(Date.now() + Math.min(60, 2 ** Math.min(event.attempts, 6)) * 60_000);
      await managementDatabase.billingWebhookEvent.update({ where: { id: event.id }, data: { nextRunAt } });
    }
  }

  const attempt = await managementDatabase.$transaction(async (db) => {
    const [queued] = await db.$queryRaw<{ reference: string }[]>`
      SELECT reference FROM public.billing_attempts
      WHERE mode = ${config.provider.mode} AND next_check_at <= CURRENT_TIMESTAMP
      ORDER BY next_check_at, reference LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!queued) return null;
    return db.billingAttempt.update({ where: { reference: queued.reference },
      data: { nextCheckAt: new Date(Date.now() + 15 * 60_000) }, select: { reference: true } });
  });
  if (attempt) {
    await reconcileBillingAttempt(config, attempt.reference).catch((error: unknown) => {
      // Leave the leased payment scheduled for another attempt.
      if (!(error instanceof ServiceUnavailableError)) throw error;
    });
  }
  return Boolean(event || attempt);
}
