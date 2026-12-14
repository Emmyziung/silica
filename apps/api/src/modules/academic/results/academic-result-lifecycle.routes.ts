import { Router } from "express";
import { z } from "zod";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { NotFoundError } from "../../../shared/errors/http-errors.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import {
  academicResultActionSchema, academicResultCorrectionSchema, academicResultCutoffSchema, academicResultQueueSchema,
  academicResultTargetSchema, academicReviewPolicySchema,
} from "./academic-result-lifecycle.schema.js";
import { requestAcademicResultCorrection, resultLifecycleActions, transitionAcademicResult } from "./academic-result-lifecycle.service.js";
import { listAcademicCorrectionQueue, listAcademicResultPublications, listAcademicResultQueue, listResultEntryTerms, readAcademicResultPublication } from "./academic-result-reads.js";
import { listAcademicReportQueue } from "./academic-report.service.js";
import {
  configureAcademicResultCutoff, configureAcademicReviewPolicy, readAcademicResultWindows, readAcademicReviewPolicy,
} from "./academic-result-settings.js";

export const resultEntryPath = "/academic/result-entry";
export const resultEntryTermPath = resultEntryPath + "/terms/:termId";
export const resultEntryOfferingPath = resultEntryTermPath + "/offerings/:offeringId";
export const resultEntryResultPath = resultEntryOfferingPath + "/results/:enrollmentId";

export function createAcademicResultLifecycleRouter() {
  const router = Router();
  const csrf = createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin));
  const adminOnly = requireRoles("SCHOOL_ADMIN");
  router.post([resultEntryResultPath + "/sign-off", resultEntryResultPath + "/approve"], () => {
    throw new NotFoundError();
  });

  const reviewPolicy = resultEntryPath + "/review-policy";
  router.get(reviewPolicy, adminOnly, async (request, response) =>
    response.json(successResponse(await readAcademicReviewPolicy(academicActor(request).schoolId))));
  router.put(reviewPolicy, adminOnly, csrf, requireJsonContentType, async (request, response) => {
    const { classReviewRequired } = academicReviewPolicySchema.parse(request.body);
    response.json(successResponse(await configureAcademicReviewPolicy(academicActor(request), classReviewRequired)));
  });

  const settings = resultEntryTermPath + "/lifecycle";
  router.get(settings, async (request, response) => {
    response.json(successResponse(await readAcademicResultWindows(academicActor(request).schoolId, academicIdSchema.parse(request.params.termId))));
  });
  router.put(settings, adminOnly, csrf, requireJsonContentType, async (request, response) => {
    const { teacherEntryClosesAt } = academicResultCutoffSchema.parse(request.body);
    response.json(successResponse(await configureAcademicResultCutoff(academicActor(request),
      academicIdSchema.parse(request.params.termId), new Date(teacherEntryClosesAt))));
  });

  for (const action of resultLifecycleActions) {
    const authorization = action === "publish" ? [adminOnly] : [];
    router.post(resultEntryResultPath + "/" + action, ...authorization, csrf, requireJsonContentType, async (request, response) => {
      const { revision } = academicResultActionSchema.parse(request.body);
      const actor = academicActor(request);
      const target = academicResultTargetSchema.parse(request.params);
      await enforceProtectedRate(request, "RESULT_WRITE");
      const result = await transitionAcademicResult(actor, target, action, revision);
      response.json(successResponse(result));
    });
  }
  router.post(resultEntryResultPath + "/request-correction", adminOnly, csrf, requireJsonContentType, async (request, response) => {
    const { revision, reason } = academicResultCorrectionSchema.parse(request.body);
    const actor = academicActor(request);
    const target = academicResultTargetSchema.parse(request.params);
    await enforceProtectedRate(request, "RESULT_WRITE");
    const correction = await requestAcademicResultCorrection(actor, target, revision, reason);
    response.json(successResponse(correction));
  });
  router.get(resultEntryResultPath + "/publications", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicResultPublications(academicActor(request), academicResultTargetSchema.parse(request.params), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(resultEntryResultPath + "/publications/:version", async (request, response) => {
    const { version, ...target } = academicResultTargetSchema.extend({
      version: z.string().regex(/^[1-9]\d{0,9}$/u).transform(Number).pipe(z.number().int().max(2_147_483_647)),
    }).parse(request.params);
    response.json(successResponse(await readAcademicResultPublication(academicActor(request), target, version)));
  });
  router.get(resultEntryPath + "/terms", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listResultEntryTerms(academicActor(request), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(resultEntryTermPath + "/queue", async (request, response) => {
    const { kind, status, reportStatus, correctionState, classId, subjectId, ...page } = academicResultQueueSchema.parse(request.query);
    const actor = academicActor(request);
    const termId = academicIdSchema.parse(request.params.termId);
    const result = kind === "corrections" ? await listAcademicCorrectionQueue(actor, termId, page, { classId, subjectId, correctionState }) :
      kind === "reports" ? await listAcademicReportQueue(actor, termId, page, { classId, reportStatus }) :
        await listAcademicResultQueue(actor, termId, page, status, { classId, subjectId });
    response.json(listResponse<unknown>(result.records, { ...page, total: result.total }));
  });

  return router;
}
