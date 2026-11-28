import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { tenantNotFoundError } from "../../schools/school.errors.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import type { RecoveryScope } from "./recovery-request.repository.js";
import type { RecoveryRequestService } from "./recovery-request.service.js";

export function platformRecoveryScope(): RecoveryScope {
  return { schoolId: null };
}

export function tenantRecoveryScope(request: Request): RecoveryScope {
  if (!request.tenant) {
    throw tenantNotFoundError();
  }
  return { schoolId: request.tenant.id, schoolSlug: request.tenant.slug };
}

export function createRecoveryRequestController(
  resolveScope: (request: Request) => RecoveryScope,
  service: Pick<RecoveryRequestService, "request">,
): RequestHandler {
  return async (request, response, next) => {
    protectAuthenticationResponse(response);
    try {
      const result = await service.request(request.body, resolveScope(request));
      response.status(202).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}
