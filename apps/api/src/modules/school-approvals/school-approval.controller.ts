import type { RequestHandler } from "express";
import { z } from "zod";

import { successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { enforceProtectedRate, type ProtectedRateCheck } from "../auth/rate-limits/protected-rate-limit.js";
import { authenticatedContext } from "../auth/sessions/session.middleware.js";
import {
  schoolApprovalService,
  type SchoolApprovalService,
} from "./school-approval.service.js";

export function createSchoolApprovalController(
  service: Pick<SchoolApprovalService, "approve"> = schoolApprovalService,
  checkRate: ProtectedRateCheck = enforceProtectedRate,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const context = authenticatedContext(request);
      const schoolId = z.uuid().parse(request.params.schoolId);
      await checkRate(request, "PLATFORM_ACTION");
      const result = await service.approve({
        actorUserId: context.userId,
        sessionId: context.sessionId,
        schoolId,
      });

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}
