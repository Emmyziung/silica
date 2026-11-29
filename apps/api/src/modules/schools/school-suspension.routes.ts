import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";

import { UserRole } from "../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { authenticatedCsrfBinding } from "../auth/csrf/csrf-origin.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { enforceProtectedRate } from "../auth/rate-limits/protected-rate-limit.js";
import { authenticatedContext, requireRoles } from "../auth/sessions/session.middleware.js";
import { schoolSuspensionService, type SchoolSuspensionService } from "./school-suspension.service.js";

export function createSchoolSuspensionRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<SchoolSuspensionService, "suspend"> = schoolSuspensionService,
): Router {
  const router = Router();
  router.post("/schools/:schoolId/suspend",
    (_request, response, next) => {
      protectAuthenticationResponse(response);
      next();
    },
    authenticate,
    createCsrfProtection(authenticatedCsrfBinding(resolveOrigin)),
    requireJsonContentType,
    requireRoles(UserRole.PLATFORM_ADMIN),
    async (request, response) => {
      z.strictObject({}).parse(request.body);
      const schoolId = z.uuid().parse(request.params.schoolId);
      await enforceProtectedRate(request, "PLATFORM_ACTION");
      const result = await service.suspend(schoolId, authenticatedContext(request));
      response.json(successResponse(result));
    },
  );
  return router;
}
