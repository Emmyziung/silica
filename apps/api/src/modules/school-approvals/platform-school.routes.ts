import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { SchoolStatus } from "../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { listResponse, successResponse } from "../../shared/http/api-response.js";
import { pageSchema } from "../academic/academic.schema.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, platformCsrfOrigin, publicCsrfOrigin } from "../auth/csrf/csrf-origin.js";
import { csrfBindingForOrigin } from "../auth/login/login.controller.js";
import { waitForPublicAuthResponse } from "../auth/public-auth-response-floor.js";
import { enforceProtectedRate } from "../auth/rate-limits/protected-rate-limit.js";
import { authenticatedContext, requireRoles } from "../auth/sessions/session.middleware.js";
import { resendSchoolVerificationSchema } from "../registration/registration.schema.js";
import { listPlatformSchoolEvents, listPlatformSchools, platformSchoolDetail } from "./platform-school-read.js";
import { decideSchoolReopening, reactivateSchool, rejectSchool, requestSchoolReopening, resendSchoolDecision } from "./school-application.service.js";

const schoolListQuery = pageSchema.extend({ status: z.enum(SchoolStatus).optional(), search: z.string().max(160).optional(),
  queue: z.literal("reopening").optional() });
const eventQuery = pageSchema.extend({ eventType: z.string().max(64).optional() });
const note = z.string().trim().min(1).max(1000);

export function createPublicSchoolDecisionRouter(resendThrottle: RequestHandler, proofThrottle: RequestHandler) {
  const router = Router();
  const boundary = [createCsrfProtection(csrfBindingForOrigin(publicCsrfOrigin)), requireJsonContentType];
  router.post("/schools/resend-decision", ...boundary, resendThrottle, async (request, response) => {
    const startedAt = performance.now();
    const { schoolSlug, email } = resendSchoolVerificationSchema.parse(request.body);
    await resendSchoolDecision(schoolSlug, email);
    await waitForPublicAuthResponse(startedAt);
    response.status(202).json(successResponse({ status: "DECISION_RESEND_ACCEPTED" }));
  });
  router.post("/schools/request-reopening", ...boundary, proofThrottle, async (request, response) => {
    const input = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u), note }).parse(request.body);
    response.status(201).json(successResponse(await requestSchoolReopening(input.token, input.note)));
  });
  return router;
}

export function createPlatformSchoolRouter(authenticate: RequestHandler) {
  const router = Router();
  const authorized = [authenticate, requireRoles("PLATFORM_ADMIN")];
  const mutation = [...authorized, createCsrfProtection(authenticatedCsrfBinding(platformCsrfOrigin)), requireJsonContentType];
  router.get("/schools", ...authorized, async (request, response) => {
    const query = schoolListQuery.parse(request.query);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { records, total, statuses, reopeningCount } = await listPlatformSchools(authenticatedContext(request), query);
    const page = listResponse(records, { page: query.page, pageSize: query.pageSize, total });
    response.json({ ...page, meta: { ...page.meta, statuses, reopeningCount } });
  });
  router.get("/schools/:schoolId", ...authorized, async (request, response) => {
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    response.json(successResponse(await platformSchoolDetail(authenticatedContext(request), z.uuid().parse(request.params.schoolId))));
  });
  router.get("/schools/:schoolId/security-events", ...authorized, async (request, response) => {
    const query = eventQuery.parse(request.query);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { records, total } = await listPlatformSchoolEvents(authenticatedContext(request), z.uuid().parse(request.params.schoolId), query);
    response.json(listResponse(records, { ...query, total }));
  });
  router.post("/schools/:schoolId/reject", ...mutation, async (request, response) => {
    const schoolId = z.uuid().parse(request.params.schoolId);
    const { reason } = z.strictObject({ reason: note }).parse(request.body);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    response.json(successResponse(await rejectSchool(authenticatedContext(request), schoolId, reason)));
  });
  router.post("/schools/:schoolId/reopening/:requestId", ...mutation, async (request, response) => {
    const { schoolId, requestId } = z.object({ schoolId: z.uuid(), requestId: z.uuid() }).parse(request.params);
    const { decision } = z.strictObject({ decision: z.enum(["REOPEN", "CLOSE"]) }).parse(request.body);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    response.json(successResponse(await decideSchoolReopening(authenticatedContext(request), schoolId, requestId, decision === "REOPEN")));
  });
  router.post("/schools/:schoolId/reactivate", ...mutation, async (request, response) => {
    z.strictObject({}).parse(request.body);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    response.json(successResponse(await reactivateSchool(authenticatedContext(request), z.uuid().parse(request.params.schoolId))));
  });
  return router;
}
