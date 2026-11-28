import type { RequestHandler } from "express";

import { successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { authenticatedContext } from "../auth/sessions/session.middleware.js";
import {
  schoolApprovalService,
  type SchoolApprovalService,
} from "./school-approval.service.js";

export function createSchoolApprovalController(
  service: Pick<SchoolApprovalService, "approve"> = schoolApprovalService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const context = authenticatedContext(request);
      const result = await service.approve({
        actorUserId: context.userId,
        sessionId: context.sessionId,
        schoolId: request.params.schoolId,
      });

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}
