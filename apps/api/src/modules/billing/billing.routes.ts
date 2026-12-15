import { Router, type RequestHandler } from "express";
import { z } from "zod";

import { env } from "../../config/env.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { ForbiddenError, ServiceUnavailableError } from "../../shared/errors/http-errors.js";
import { listResponse, successResponse } from "../../shared/http/api-response.js";
import { emptyActionSchema, pageSchema } from "../academic/academic.schema.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, platformCsrfOrigin, tenantCsrfOrigin } from "../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../auth/rate-limits/protected-rate-limit.js";
import { authenticatedContext, requireRoles } from "../auth/sessions/session.middleware.js";
import { creditPriceKobo, starterCollectionLimitKobo, type BillingConfiguration } from "./billing-config.js";
import { continueBillingOrder, createBillingOrder, listSchoolOrders, maxPurchaseCredits, readSchoolOrder, schoolOrder,
  starterPurchaseCredits } from "./billing-orders.js";
import { operatorBillingQueue, recheckSchoolOrder, reconcileBillingAttempt, recordRefundReview,
  requireBillingOperator } from "./billing-reconciliation.js";

const orderInput = z.strictObject({ intentId: z.uuid(), quantity: z.number().int().min(1).max(maxPurchaseCredits) });
const referenceSchema = z.string().min(1).max(80).regex(/^[a-zA-Z0-9.-]+$/u);
const decisionInput = z.strictObject({
  decision: z.enum(["REFUND_REVIEW", "RESUME_RECOVERY"]),
  reason: z.string().trim().min(4).max(1000),
});

function configured(config: BillingConfiguration | null) {
  if (!config) throw new ServiceUnavailableError({ message: "Online payment is unavailable. Contact the platform operator for credits." });
  return config;
}

export function createSchoolBillingRouter(authenticate: RequestHandler, config: BillingConfiguration | null) {
  const router = Router();
  const school = Router();
  const mode = config?.provider.mode ?? (env.NODE_ENV === "production" ? "live" : "test");
  const csrf = createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin));
  router.use("/billing", authenticate, requireRoles("SCHOOL_ADMIN"), csrf, school);
  school.get("/settings", (_request, response) => {
    response.json(successResponse({ mode, checkoutEnabled: config !== null && !config.checkoutPaused,
      unitPriceKobo: creditPriceKobo, maximumQuantity: config?.starterAccount ? starterPurchaseCredits : maxPurchaseCredits }));
  });
  school.get("/orders", async (request, response) => {
    if (!request.tenant) throw new ForbiddenError();
    const page = pageSchema.parse(request.query);
    const { records, total } = await listSchoolOrders(request.tenant.id, mode, page);
    response.json(listResponse(records, { ...page, total }));
  });
  school.get("/orders/:orderId", async (request, response) => {
    if (!request.tenant) throw new ForbiddenError();
    response.json(successResponse(await schoolOrder(request.tenant.id, z.uuid().parse(request.params.orderId), mode)));
  });
  school.post("/orders", requireJsonContentType, async (request, response) => {
    if (!request.tenant) throw new ForbiddenError();
    await enforceProtectedRate(request, "BILLING_WRITE");
    const result = await createBillingOrder(authenticatedContext(request), request.tenant, orderInput.parse(request.body),
      configured(config), tenantCsrfOrigin(request));
    response.json(successResponse(result));
  });
  school.post("/orders/:orderId/checkout", requireJsonContentType, async (request, response) => {
    if (!request.tenant) throw new ForbiddenError();
    emptyActionSchema.parse(request.body);
    await enforceProtectedRate(request, "BILLING_WRITE");
    const provider = configured(config);
    const order = await readSchoolOrder(request.tenant.id, z.uuid().parse(request.params.orderId), mode);
    await recheckSchoolOrder(provider, order, true);
    response.json(successResponse(await continueBillingOrder(authenticatedContext(request), order.id, tenantCsrfOrigin(request), provider)));
  });
  school.post("/orders/:orderId/check", requireJsonContentType, async (request, response) => {
    if (!request.tenant) throw new ForbiddenError();
    emptyActionSchema.parse(request.body);
    await enforceProtectedRate(request, "BILLING_WRITE");
    const order = await readSchoolOrder(request.tenant.id, z.uuid().parse(request.params.orderId), mode);
    await recheckSchoolOrder(configured(config), order);
    response.json(successResponse(await schoolOrder(request.tenant.id, order.id, mode)));
  });
  return router;
}

export function createOperatorBillingRouter(authenticate: RequestHandler, config: BillingConfiguration | null) {
  const router = Router();
  const operator = Router();
  const mode = config?.provider.mode ?? (env.NODE_ENV === "production" ? "live" : "test");
  router.use("/billing", authenticate, requireRoles("PLATFORM_ADMIN"),
    createCsrfProtection(authenticatedCsrfBinding(platformCsrfOrigin)), operator);
  operator.get("/payments", async (request, response) => {
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { page, pageSize, from, through, ...filter } = pageSchema.extend({
      reference: referenceSchema.optional(), schoolId: z.uuid().optional(), review: z.literal("true").optional(),
      status: z.enum(["INITIALIZING", "PENDING", "FAILED", "SUCCEEDED", "REVIEW", "REVERSED"]).optional(),
      from: z.iso.date().optional(), through: z.iso.date().optional(),
    }).parse(request.query);
    const { review, ...fields } = filter;
    const { records, total, observedCollectionsKobo } = await operatorBillingQueue(mode, { page, pageSize }, {
      ...(fields.reference ? { reference: fields.reference } : {}), ...(fields.schoolId ? { schoolId: fields.schoolId } : {}),
      ...(fields.status ? { status: fields.status } : {}), review: review === "true",
      ...(from ? { updatedFrom: new Date(from + "T00:00:00+01:00") } : {}),
      ...(through ? { updatedBefore: new Date(Date.parse(through + "T00:00:00+01:00") + 86_400_000) } : {}),
    });
    const listing = listResponse(records, { page, pageSize, total });
    response.json({ ...listing, meta: { ...listing.meta, mode, observedCollectionsKobo,
      collectionLimitKobo: config?.starterAccount ? starterCollectionLimitKobo : null } });
  });
  operator.post("/payments/:reference/check", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const actor = authenticatedContext(request);
    await requireBillingOperator(actor);
    const reference = referenceSchema.parse(request.params.reference);
    const { orderId } = await reconcileBillingAttempt(configured(config), reference, actor,
      typeof request.id === "string" ? request.id : undefined);
    response.json(successResponse({ orderId }));
  });
  operator.post("/payments/:reference/recovery", requireJsonContentType, async (request, response) => {
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { decision, reason } = decisionInput.parse(request.body);
    await recordRefundReview(authenticatedContext(request), mode, referenceSchema.parse(request.params.reference),
      decision, reason, typeof request.id === "string" ? request.id : undefined);
    response.json(successResponse({ recorded: true }));
  });
  return router;
}
