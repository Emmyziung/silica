import { Router, type RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { authenticatedContext, requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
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
  return router;
}
