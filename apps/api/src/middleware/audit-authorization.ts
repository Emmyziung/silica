import type { ErrorRequestHandler } from "express";

import { auditBoundaryDenial, type BoundaryAuditor } from "../modules/auth/security-audit/boundary-audit.js";
import { SessionNotFoundError } from "../modules/auth/sessions/session.errors.js";
import { ForbiddenError, ScopedResourceUnavailableError } from "../shared/errors/http-errors.js";

export function auditAuthorizationDenials(audit: BoundaryAuditor): ErrorRequestHandler {
  return async (error: unknown, request, _response, next) => {
    const context = request.auth;
    if (context) {
      if (error instanceof ForbiddenError) {
        await auditBoundaryDenial(audit, request, "authorization_denied", context.schoolId, context.userId);
      } else if (context.schoolId !== null && (
        error instanceof ScopedResourceUnavailableError || error instanceof SessionNotFoundError
      )) {
        await auditBoundaryDenial(audit, request, "tenant_resource_unavailable", context.schoolId, context.userId);
      }
    }
    next(error);
  };
}
