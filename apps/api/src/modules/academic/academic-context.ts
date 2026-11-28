import type { Request } from "express";

import { ForbiddenError } from "../../shared/errors/http-errors.js";
import { authenticatedContext } from "../auth/sessions/session.middleware.js";

export function academicActor(request: Request) {
  const actor = authenticatedContext(request);
  const schoolId = request.tenant?.id;
  if (!schoolId || actor.schoolId !== schoolId) throw new ForbiddenError();
  return { schoolId, userId: actor.userId, role: actor.role, sessionId: actor.sessionId,
    ...(typeof request.id === "string" ? { requestId: request.id } : {}) };
}
