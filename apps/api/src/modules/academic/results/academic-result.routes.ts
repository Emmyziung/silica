import { Router, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import {
  createAcademicResultLifecycleRouter, resultEntryOfferingPath, resultEntryPath, resultEntryResultPath, resultEntryTermPath,
} from "./academic-result-lifecycle.routes.js";
import { academicResultTargetSchema } from "./academic-result-lifecycle.schema.js";
import { academicResultWriteSchema } from "./academic-result.schema.js";
import { academicResultRoster, academicResultRules, getAcademicResult, listAcademicResultOfferings, saveAcademicResult } from "./academic-result.service.js";

export function createAcademicResultRouter(authenticate: RequestHandler): Router {
  const router = Router();
  const offerings = resultEntryTermPath + "/offerings";
  const offering = resultEntryOfferingPath;
  const result = resultEntryResultPath;
  router.use(resultEntryPath, authenticate, requireRoles("TEACHER", "SCHOOL_ADMIN"));
  router.use(createAcademicResultLifecycleRouter());

  router.get(offerings, async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicResultOfferings(academicActor(request), academicIdSchema.parse(request.params.termId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(offering + "/roster", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await academicResultRoster(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(offering + "/rules", async (request, response) => {
    response.json(successResponse(await academicResultRules(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId))));
  });
  router.get(result, async (request, response) => {
    response.json(successResponse(await getAcademicResult(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId), academicIdSchema.parse(request.params.enrollmentId))));
  });
  router.put(result, createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)), requireJsonContentType, async (request, response) => {
    const actor = academicActor(request);
    const target = academicResultTargetSchema.parse(request.params);
    const input = academicResultWriteSchema.parse(request.body);
    await enforceProtectedRate(request, "RESULT_WRITE");
    const draft = await saveAcademicResult(actor, target, input);
    response.status(draft.revision === 1 ? 201 : 200).json(successResponse(draft));
  });
  return router;
}
