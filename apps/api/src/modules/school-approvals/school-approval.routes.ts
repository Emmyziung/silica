import type { Request, RequestHandler } from "express";
import { Router } from "express";

import { UserRole } from "../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import type { ProtectedRateCheck } from "../auth/rate-limits/protected-rate-limit.js";
import {
  authenticatedContext,
  requireRoles,
} from "../auth/sessions/session.middleware.js";
import { createSchoolApprovalController } from "./school-approval.controller.js";
import {
  schoolApprovalService,
  type SchoolApprovalService,
} from "./school-approval.service.js";

export function createSchoolApprovalRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<SchoolApprovalService, "approve"> = schoolApprovalService,
  checkRate?: ProtectedRateCheck,
): Router {
  const router = Router();
  const csrf = createCsrfProtection((request) => ({
    audience: resolveOrigin(request),
    sessionId: authenticatedContext(request).sessionId,
  }));

  router.post(
    "/schools/:schoolId/approve",
    authenticate,
    csrf,
    requireJsonContentType,
    requireRoles(UserRole.PLATFORM_ADMIN),
    createSchoolApprovalController(service, checkRate),
  );

  return router;
}
