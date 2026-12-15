import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { requireJsonContentType } from "../../../middleware/require-json.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema } from "../academic.schema.js";
import { readAcademicOperations } from "./academic-operations.service.js";
import { createSavedResultFilter, deleteSavedResultFilter, listSavedResultFilters, renameSavedResultFilter,
  savedFilterName, savedResultFilterSchema } from "./saved-result-filter.service.js";

export function createAcademicOperationsRouter(authenticate: RequestHandler) {
  const router = Router();
  const filters = "/academic/result-filters";
  const write = [createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)), requireJsonContentType];
  router.get("/academic/operations", authenticate, requireRoles("SCHOOL_ADMIN"), async (request, response) =>
    response.json(successResponse(await readAcademicOperations(academicActor(request)))));
  router.use(filters, authenticate, requireRoles("SCHOOL_ADMIN", "TEACHER"));
  router.get(filters, async (request, response) => response.json(successResponse(await listSavedResultFilters(academicActor(request)))));
  router.post(filters, ...write, async (request, response) => response.status(201).json(successResponse(
    await createSavedResultFilter(academicActor(request), savedResultFilterSchema.parse(request.body)))));
  router.patch(filters + "/:id", ...write, async (request, response) => {
    const { name } = z.strictObject({ name: savedFilterName }).parse(request.body);
    response.json(successResponse(await renameSavedResultFilter(academicActor(request), academicIdSchema.parse(request.params.id), name)));
  });
  router.delete(filters + "/:id", ...write, async (request, response) =>
    response.json(successResponse(await deleteSavedResultFilter(academicActor(request), academicIdSchema.parse(request.params.id)))));
  return router;
}
