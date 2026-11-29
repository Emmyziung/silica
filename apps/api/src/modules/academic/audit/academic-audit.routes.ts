import { Router } from "express";

import { listResponse } from "../../../shared/http/api-response.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { academicActor } from "../academic-context.js";
import { listAcademicAuditEvents } from "./academic-audit.repository.js";
import { academicAuditQuerySchema } from "./academic-audit.schema.js";

export function createAcademicAuditRouter(): Router {
  const router = Router();
  router.get("/audit-events", async (request, response) => {
    const query = academicAuditQuerySchema.parse(request.query);
    const { schoolId } = academicActor(request);
    await enforceProtectedRate(request, "AUDIT_READ");
    const { records, total } = await listAcademicAuditEvents(schoolId, query);
    response.json(listResponse(records, { page: query.page, pageSize: query.pageSize, total }));
  });
  return router;
}
