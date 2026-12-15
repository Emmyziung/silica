import { Router, type RequestHandler } from "express";
import { z } from "zod";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, platformCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { authenticatedContext, requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema, pageSchema } from "../academic.schema.js";
import { academicCreditGrantSchema } from "./academic-credit.schema.js";
import { listPlatformCreditTerms, platformCreditLedger } from "./platform-credit-read.js";
import {
  academicCreditBalance, changeAcademicCreditActivation, listAcademicCreditActivations, recordAcademicCreditGrant,
} from "./academic-credit.service.js";

export function createPlatformAcademicCreditRouter(authenticate: RequestHandler): Router {
  const router = Router();
  router.get("/schools/:schoolId/credit-terms", authenticate, requireRoles("PLATFORM_ADMIN"), async (request, response) => {
    const page = pageSchema.parse(request.query);
    const schoolId = academicIdSchema.parse(request.params.schoolId);
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { records, total } = await listPlatformCreditTerms(authenticatedContext(request), schoolId, page);
    response.json(listResponse(records, { ...page, total }));
  });
  const grantPaths = ["/schools/:schoolId/credit-grants", "/schools/:schoolId/terms/:termId/credit-grants"];
  router.get(grantPaths, authenticate, requireRoles("PLATFORM_ADMIN"), async (request, response) => {
    const { reference, ...page } = pageSchema.extend({ reference: z.string().trim().min(1).max(128).optional() }).parse(request.query);
    const schoolId = academicIdSchema.parse(request.params.schoolId);
    const termId = academicIdSchema.optional().parse(request.params.termId) ?? null;
    await enforceProtectedRate(request, "PLATFORM_ACTION");
    const { term, balance, records, total } = await platformCreditLedger(authenticatedContext(request), schoolId, termId, page, reference);
    const ledger = listResponse(records, { ...page, total });
    response.json({ ...ledger, meta: { ...ledger.meta, term, balance } });
  });
  router.post(grantPaths, authenticate, requireRoles("PLATFORM_ADMIN"),
    createCsrfProtection(authenticatedCsrfBinding(platformCsrfOrigin)), requireJsonContentType, async (request, response) => {
      const schoolId = academicIdSchema.parse(request.params.schoolId);
      const termId = academicIdSchema.optional().parse(request.params.termId) ?? null;
      const input = academicCreditGrantSchema.parse(request.body);
      await enforceProtectedRate(request, "PLATFORM_ACTION");
      const { grant, created } = await recordAcademicCreditGrant(authenticatedContext(request),
        schoolId, termId, input, typeof request.id === "string" ? request.id : undefined);
      response.status(created ? 201 : 200).json(successResponse(grant));
    });
  return router;
}

export function createAcademicCreditRouter(): Router {
  const router = Router();
  router.get("/credits", async (request, response) => {
    response.json(successResponse(await academicCreditBalance(academicActor(request).schoolId)));
  });
  router.get("/terms/:termId/credits", async (request, response) => {
    const balance = await academicCreditBalance(academicActor(request).schoolId, academicIdSchema.parse(request.params.termId));
    response.json(successResponse(balance));
  });
  router.get("/terms/:termId/credits/students", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicCreditActivations(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  const path = "/terms/:termId/credits/students/:studentId";
  router.put(path, requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    const activation = await changeAcademicCreditActivation(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.studentId), true);
    response.json(successResponse(activation));
  });
  router.delete(path, async (request, response) => {
    await changeAcademicCreditActivation(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.studentId), false);
    response.status(204).end();
  });
  return router;
}
