import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { changeAcademicImport, createAcademicImport, listAcademicImports, previewAcademicImport, readAcademicImport, stageAcademicImport } from "./academic-import.service.js";
import { createImportSchema, importPreviewSchema, importRowsSchema } from "./academic-import.schema.js";

export function createAcademicImportRouter(authenticate: RequestHandler) {
  const router = Router();
  const path = "/academic/imports";
  const write = [createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)), requireJsonContentType];
  router.use(path, authenticate, requireRoles("SCHOOL_ADMIN", "TEACHER"));
  router.get(path, async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicImports(academicActor(request), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(path + "/:id", async (request, response) => {
    response.json(successResponse(await readAcademicImport(academicActor(request), academicIdSchema.parse(request.params.id),
      pageSchema.parse(request.query))));
  });
  router.post(path + "/preview", ...write, async (request, response) => {
    const { target, rows } = importPreviewSchema.parse(request.body);
    await enforceProtectedRate(request, "ACADEMIC_IMPORT");
    response.json(successResponse(await previewAcademicImport(academicActor(request), target, rows)));
  });
  router.post(path, ...write, async (request, response) => {
    const input = createImportSchema.parse(request.body);
    await enforceProtectedRate(request, "ACADEMIC_IMPORT");
    response.status(201).json(successResponse(await createAcademicImport(academicActor(request), input)));
  });
  router.post(path + "/:id/rows", ...write, async (request, response) => {
    const { rows } = importRowsSchema.parse(request.body);
    await enforceProtectedRate(request, "ACADEMIC_IMPORT");
    response.json(successResponse(await stageAcademicImport(academicActor(request), academicIdSchema.parse(request.params.id), rows)));
  });
  router.post(path + "/:id/state", ...write, async (request, response) => {
    const { action } = z.strictObject({ action: z.enum(["start", "retry", "cancel"]) }).parse(request.body);
    await enforceProtectedRate(request, "ACADEMIC_IMPORT");
    response.json(successResponse(await changeAcademicImport(academicActor(request), academicIdSchema.parse(request.params.id), action)));
  });
  return router;
}
