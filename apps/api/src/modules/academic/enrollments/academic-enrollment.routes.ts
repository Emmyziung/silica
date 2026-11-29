import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema } from "../academic.schema.js";
import { createEnrollmentSchema, enrollmentListSchema, transferEnrollmentSchema } from "./academic-enrollment.schema.js";
import { createAcademicEnrollment, getAcademicEnrollment, listAcademicEnrollments, transferAcademicEnrollment, withdrawAcademicEnrollment } from "./academic-enrollment.service.js";

export function createAcademicEnrollmentRouter(): Router {
  const router = Router();
  router.post("/terms/:termId/enrollments", requireJsonContentType, async (request, response) => {
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    const enrollment = await createAcademicEnrollment(scope, createEnrollmentSchema.parse(request.body));
    response.status(201).json(successResponse(enrollment));
  });
  router.get("/terms/:termId/enrollments", async (request, response) => {
    const query = enrollmentListSchema.parse(request.query);
    const { records, total } = await listAcademicEnrollments(academicActor(request).schoolId, academicIdSchema.parse(request.params.termId), query);
    response.json(listResponse(records, { page: query.page, pageSize: query.pageSize, total }));
  });
  router.get("/terms/:termId/enrollments/:id", async (request, response) => {
    const enrollment = await getAcademicEnrollment(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), academicIdSchema.parse(request.params.id));
    response.json(successResponse(enrollment));
  });
  router.post("/terms/:termId/enrollments/:id/transfer", requireJsonContentType, async (request, response) => {
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    const { classId } = transferEnrollmentSchema.parse(request.body);
    const enrollment = await transferAcademicEnrollment(scope, academicIdSchema.parse(request.params.id), classId);
    response.json(successResponse(enrollment));
  });
  router.post("/terms/:termId/enrollments/:id/withdraw", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    response.json(successResponse(await withdrawAcademicEnrollment(scope, academicIdSchema.parse(request.params.id))));
  });
  return router;
}
