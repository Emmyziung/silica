import { Router, type RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { authenticatedContext, requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { listGuardianCards, readFamilyCard, readGuardianCard } from "../report-cards/report-card.service.js";
import { cardVersionSchema } from "../report-cards/report-card.schema.js";
import { listGuardianResults, listGuardianStudents } from "./academic-guardian.service.js";
import { readFamilyResults } from "./family-result.service.js";

const privateResults: RequestHandler = (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
};

export function createGuardianRouter(authenticate: RequestHandler) {
  const router = Router();
  router.use("/guardian", authenticate, requireRoles("GUARDIAN"), privateResults);
  router.get("/guardian/students", async (request, response) => {
    const actor = authenticatedContext(request);
    response.json(successResponse(await listGuardianStudents({ ...actor, schoolId: requireAcademicRecord(actor.schoolId) })));
  });
  router.get("/guardian/students/:id/results", async (request, response) => {
    const actor = authenticatedContext(request);
    response.json(successResponse(await listGuardianResults({ ...actor, schoolId: requireAcademicRecord(actor.schoolId) }, academicIdSchema.parse(request.params.id))));
  });
  router.get("/guardian/students/:id/published", async (request, response) => {
    const term = academicIdSchema.optional().parse(request.query.term);
    response.json(successResponse(await readFamilyResults(academicActor(request), academicIdSchema.parse(request.params.id), term)));
  });
  router.get("/guardian/students/:id/report-cards/:enrollmentId/versions/:version", async (request, response) => {
    const { id, enrollmentId, version } = request.params;
    response.json(successResponse(await readFamilyCard(academicActor(request), academicIdSchema.parse(enrollmentId), {
      studentId: academicIdSchema.parse(id), version: cardVersionSchema.parse(version), download: request.query.download === "pdf",
    })));
  });
  router.get("/guardian/students/:id/report-cards", async (request, response) => {
    response.json(successResponse(await listGuardianCards(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.get("/guardian/students/:id/report-cards/:enrollmentId", async (request, response) => {
    const version = request.query.download === "pdf" ? cardVersionSchema.parse(request.query.version) : undefined;
    response.json(successResponse(await readGuardianCard(academicActor(request), academicIdSchema.parse(request.params.id),
      academicIdSchema.parse(request.params.enrollmentId), version)));
  });
  return router;
}

export function createStudentResultRouter(authenticate: RequestHandler) {
  const router = Router();
  router.use("/student", authenticate, requireRoles("STUDENT"), privateResults);
  router.get("/student/published", async (request, response) => {
    response.json(successResponse(await readFamilyResults(academicActor(request), undefined, academicIdSchema.optional().parse(request.query.term))));
  });
  router.get("/student/report-cards/:enrollmentId/versions/:version", async (request, response) => {
    response.json(successResponse(await readFamilyCard(academicActor(request), academicIdSchema.parse(request.params.enrollmentId), {
      version: cardVersionSchema.parse(request.params.version), download: request.query.download === "pdf",
    })));
  });
  return router;
}
