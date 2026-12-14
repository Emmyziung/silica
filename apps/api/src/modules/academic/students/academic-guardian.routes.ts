import { Router, type RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { authenticatedContext, requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { listGuardianCards, readGuardianCard } from "../report-cards/report-card.service.js";
import { cardVersionSchema } from "../report-cards/report-card.schema.js";
import { listGuardianResults, listGuardianStudents } from "./academic-guardian.service.js";

export function createGuardianRouter(authenticate: RequestHandler) {
  const router = Router();
  router.use("/guardian", authenticate, requireRoles("GUARDIAN"));
  router.get("/guardian/students", async (request, response) => {
    const actor = authenticatedContext(request);
    response.json(successResponse(await listGuardianStudents({ ...actor, schoolId: requireAcademicRecord(actor.schoolId) })));
  });
  router.get("/guardian/students/:id/results", async (request, response) => {
    const actor = authenticatedContext(request);
    response.json(successResponse(await listGuardianResults({ ...actor, schoolId: requireAcademicRecord(actor.schoolId) }, academicIdSchema.parse(request.params.id))));
  });
  router.get("/guardian/students/:id/report-cards", async (request, response) => {
    response.set("Cache-Control", "private, no-store");
    response.json(successResponse(await listGuardianCards(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.get("/guardian/students/:id/report-cards/:enrollmentId", async (request, response) => {
    response.set("Cache-Control", "private, no-store");
    const version = request.query.download === "pdf" ? cardVersionSchema.parse(request.query.version) : undefined;
    response.json(successResponse(await readGuardianCard(academicActor(request), academicIdSchema.parse(request.params.id),
      academicIdSchema.parse(request.params.enrollmentId), version)));
  });
  return router;
}
